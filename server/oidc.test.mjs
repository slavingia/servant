// Login.gov sign-in against a stand-in provider on this computer: what it is asked, what is checked, and who gets in.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { testFetch } from "./encrypted-test-client.mjs";
import { TERMS_ITEMS, TERMS_VERSION } from "./terms.mjs";
import { createAccessTokens } from "./access-tokens.mjs";
import { createSignIn, personFor, signInAllowed, signInSettings, signInWarning } from "./oidc.mjs";
import { signedInPage } from "./signed-in-page.mjs";

for (const key of Object.keys(process.env)) if (/^SERVANT_/.test(key)) delete process.env[key];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "servant-oidc-"));
Object.assign(process.env, { SERVANT_DATA_DIR: directory, SERVANT_WORKER_MODE: "external", SERVANT_PUSH_CONFIG: path.join(directory, "push.json") });
fs.writeFileSync(process.env.SERVANT_PUSH_CONFIG, "{}");
const pair = () => crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const client = pair();
fs.writeFileSync(path.join(directory, "sign-in.pem"), client.privateKey.export({ type: "pkcs8", format: "pem" }));

// ---------- the stand-in provider ----------
const encode = v => Buffer.from(JSON.stringify(v)).toString("base64url");
const provider = { keys: [], codes: new Map(), calls: { jwks: 0, token: 0 }, tweak: {} };
const addKey = kid => { const k = pair(); provider.keys.unshift({ kid, ...k }); return k; };
addKey("one");
let issuer;
const idp = http.createServer(async (req, res) => {
  const url = new URL(req.url, issuer), json = (body, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/.well-known/openid-configuration") return json({ issuer, authorization_endpoint: `${issuer}authorize`, token_endpoint: `${issuer}token`, userinfo_endpoint: `${issuer}userinfo`, jwks_uri: `${issuer}certs`, ...provider.tweak.metadata });
  if (url.pathname === "/certs") { provider.calls.jwks++; return json({ keys: provider.keys.map(k => ({ ...k.publicKey.export({ format: "jwk" }), kid: k.kid, use: "sig", alg: "RS256" })) }); }
  if (url.pathname === "/token") {
    provider.calls.token++;
    let body = ""; for await (const c of req) body += c;
    const form = new URLSearchParams(body), [h, c, s] = form.get("client_assertion").split("."), claims = JSON.parse(Buffer.from(c, "base64url"));
    const grant = provider.codes.get(form.get("code")); provider.codes.delete(form.get("code"));
    const good = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${c}`), client.publicKey, Buffer.from(s, "base64url")) && claims.iss === "servant:test" && claims.sub === "servant:test" && claims.aud === `${issuer}token` && claims.jti && claims.exp - claims.iat <= 300
      && form.get("client_assertion_type") === "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" && form.get("grant_type") === "authorization_code";
    if (!good || !grant) return json({ error: "no" }, 400);
    const key = provider.tweak.key || provider.keys[0], access = `access-${grant.sub}`;
    provider.person = grant;
    const head = encode({ alg: "RS256", kid: key.kid, ...provider.tweak.header });
    const payload = encode({ iss: issuer, sub: grant.sub, aud: "servant:test", nonce: grant.nonce, exp: Math.floor(Date.now() / 1000) + 300, at_hash: crypto.createHash("sha256").update(access).digest().subarray(0, 16).toString("base64url"), ...provider.tweak.claims });
    return json({ access_token: access, token_type: "Bearer", id_token: `${head}.${payload}.${crypto.sign("RSA-SHA256", Buffer.from(`${head}.${payload}`), key.privateKey).toString("base64url")}` });
  }
  if (url.pathname === "/userinfo") return req.headers.authorization === `Bearer access-${provider.person.sub}` ? json({ sub: provider.person.sub, email: provider.person.email, email_verified: true, ...provider.person.extra }) : json({}, 401);
  return json({}, 404);
});

const config = { host: "127.0.0.1", port: 0, name: "Example team", agentName: "Agent", agentAccess: "limited", publicUrl: "https://team.example.gov", webUrl: "https://app.example.gov", discoveryUrl: "", adminKey: "",
  signIn: { clientId: "servant:test", keyFile: "sign-in.pem", allow: ["example.gov", "pat@contractor.example"] } };
let server, base, mod;
before(async () => {
  await new Promise(r => idp.listen(0, "127.0.0.1", r));
  issuer = `http://127.0.0.1:${idp.address().port}/`;
  config.signIn.issuer = issuer;
  mod = await import("./server.mjs"); server = await mod.startServer(config); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await server?.shutdown(); idp.closeAllConnections(); idp.close(); fs.rmSync(directory, { recursive: true, force: true }); });
beforeEach(() => { provider.tweak = {}; });

const api = async (method, route, body, token) => {
  const res = await testFetch(directory, base + route, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const start = async (code, to = "web") => { const r = await api("POST", "/v1/pair/sign-in", { client: to, ...(code ? { code } : {}) }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
// The person signs in at the provider, which sends their browser back.
async function approve(url, who) {
  const asked = new URL(url).searchParams, code = crypto.randomUUID();
  provider.codes.set(code, { sub: `sub-${who.email.toLowerCase()}`, ...who, nonce: asked.get("nonce") });
  const back = `${base}/auth/callback?code=${code}&state=${asked.get("state")}`;
  const res = await fetch(back, { redirect: "manual" });
  return { res, back, done: new URL(res.headers.get("location") || "https://x.example/").searchParams.get("done") };
}
async function signIn(who, code) { const s = await start(code); const { done } = await approve(s.url, who); return { id: s.id, secret: s.secret, done }; }
const join = (signInProof, name, code) => api("POST", "/v1/pair", { terms: { version: TERMS_VERSION, items: TERMS_ITEMS }, device: "Browser", signIn: signInProof, ...(name ? { name } : {}), ...(code ? { code } : {}) });
const finish = (proof, code) => api("POST", "/v1/pair/sign-in/finish", { ...proof, ...(code ? { code } : {}) });
const user = id => mod.mutateStateForTest(state => state.users[id]);

test("an allowed email joins as an ordinary member with no invite, and the next device is the same person", async () => {
  const preview = await api("POST", "/v1/pair/preview", {});
  assert.deepEqual(preview.body, { team: "Example team", signIn: false, name: "", needsEmail: false, signInWith: "your work account" });
  const s = await start(), asked = new URL(s.url).searchParams;
  assert.equal(asked.get("redirect_uri"), "https://team.example.gov/auth/callback");
  assert.equal(asked.get("prompt"), "select_account");
  assert.ok(asked.get("state").length >= 22 && asked.get("nonce").length >= 22);
  assert.ok(!s.url.includes(s.secret) && !s.url.includes(s.id));
  const { res, done } = await approve(s.url, { email: "Jo.Park@example.gov" });
  assert.equal(res.status, 302);
  assert.match(res.headers.get("location"), /^https:\/\/app\.example\.gov\/pair\?done=[\w-]+$/);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  const proof = { id: s.id, secret: s.secret, done };
  assert.deepEqual((await finish(proof)).body, { email: "jo.park@example.gov", name: "", known: false });
  assert.equal((await join(proof)).body.error.code, "name_required", "asking for a name doesn't cost the sign-in");
  const joined = await join(proof, "Jo Park");
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  assert.equal(joined.body.user.role, "member");
  assert.equal((await join(proof, "Jo Two")).body.error.code, "sign_in_expired", "one sign-in joins once");
  const saved = user(joined.body.user.id);
  assert.equal(saved.agentTier, 0, "no more than anyone else starts with");
  const again = await signIn({ email: "jo.park@example.gov" });
  assert.deepEqual((await finish(again)).body, { email: "jo.park@example.gov", name: "Jo Park", known: true });
  assert.equal((await join(again)).body.user.id, joined.body.user.id);
  const people = await api("GET", "/v1/people", undefined, joined.body.token);
  assert.ok(!JSON.stringify(people.body).includes("sub-"), "nobody is told the provider's id for a person");
});

test("a sign-in works only on the device that started it and was come back to", async () => {
  const s = await start(), { done, back } = await approve(s.url, { email: "mix@example.gov" }), other = await start();
  for (const wrong of [{ id: s.id, secret: s.secret }, { id: s.id, secret: s.secret, done: "x" }, { id: s.id, secret: other.secret, done }, { id: other.id, secret: other.secret, done }, { id: s.id, done }])
    assert.equal((await finish(wrong)).body.error.code, "sign_in_expired", JSON.stringify(Object.keys(wrong)));
  const replay = await fetch(back, { redirect: "manual" });
  assert.equal(replay.status, 400, "the address the provider used works once");
  assert.match(await replay.text(), /Start again in Servant/);
  assert.equal((await fetch(`${base}/auth/callback?code=x&state=made-up`, { redirect: "manual" })).status, 400);
});

test("a phone or Mac is opened by its own address", async () => {
  const s = await start("", "app"), { res } = await approve(s.url, { email: "phone@example.gov" });
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /href="servant:\/\/pair\?done=[\w-]+"/);
  assert.match(res.headers.get("content-security-policy"), /default-src 'none'.*script-src 'nonce-/);
  assert.equal(signedInPage({ back: null, webUrl: "https://app.example.gov" }).status, 400);
});

test("a token that isn't right is refused, and the reason is not shown", async () => {
  const error = console.error, said = []; console.error = (...a) => said.push(a.join(" "));
  const stranger = { kid: "one", ...pair() };
  try {
    for (const [tweak, why] of [
      [{ claims: { aud: "someone-else" } }, /another app/], [{ claims: { iss: "https://evil.example/" } }, /someone else/], [{ claims: { exp: 1000 } }, /expired/], [{ claims: { nonce: "old" } }, /another sign-in/],
      [{ claims: { at_hash: "AAAA" } }, /another access token/], [{ claims: { sub: "sub-other" } }, /for someone else/], [{ key: stranger }, /signature is wrong/], [{ header: { alg: "none" } }, /RS256/], [{ header: { alg: "HS256" } }, /RS256/],
    ]) {
      provider.tweak = tweak; said.length = 0;
      const r = await finish(await signIn({ email: "token@example.gov" }));
      assert.equal(r.body.error.code, "sign_in_failed", String(why));
      assert.match(said.join(), why);
      assert.doesNotMatch(r.body.error.message, why);
    }
  } finally { console.error = error; }
});

test("the provider can change its signing key", async () => {
  let clock = Date.now();
  const signIns = createSignIn({ now: () => clock }), settings = signInSettings(config, directory);
  const run = async () => {
    const s = await signIns.start({ client: "web" }, settings), asked = new URL(s.url).searchParams, code = crypto.randomUUID();
    provider.codes.set(code, { sub: "sub-r", email: "r@example.gov", nonce: asked.get("nonce") });
    const back = await signIns.callback(new URLSearchParams({ code, state: asked.get("state") }), settings);
    return signIns.check({ ...s, done: back.done });
  };
  assert.equal((await run()).sub, "sub-r");
  const before = provider.calls.jwks;
  await run(); assert.equal(provider.calls.jwks, before, "known keys are not fetched again");
  addKey("two"); clock += 61_000;
  assert.equal((await run()).sub, "sub-r"); assert.equal(provider.calls.jwks, before + 1);
  provider.keys.shift();
  const late = await signIns.start({ client: "web" }, settings); clock += 61 * 60_000;
  assert.equal(await signIns.callback(new URLSearchParams({ code: "x", state: new URL(late.url).searchParams.get("state") }), settings), null, "an hour");
});

test("only allowed, confirmed addresses count", async () => {
  const allow = ["example.gov", "pat@contractor.example"];
  for (const yes of ["a@example.gov", "a@mail.example.gov", "pat@contractor.example"]) assert.ok(signInAllowed(yes, allow), yes);
  for (const no of ["a@example.gov.evil.example", "a@notexample.gov", "sam@contractor.example", "pat@sub.contractor.example"]) assert.ok(!signInAllowed(no, allow), no);
  for (const who of [{ email: "a@elsewhere.example" }, { email: "a@example.gov", extra: { email_verified: false } }, { email: "a@elsewhere.example", extra: { all_emails: ["a@example.gov"] } }])
    assert.equal((await finish(await signIn(who))).body.error.code, "email_not_allowed", "another provider's all_emails is not a promise");
  const s = await start(), back = await fetch(`${base}/auth/callback?error=access_denied&state=${new URL(s.url).searchParams.get("state")}`, { redirect: "manual" });
  assert.equal((await finish({ ...s, done: new URL(back.headers.get("location")).searchParams.get("done") })).body.error.code, "sign_in_cancelled");
});

test("Login.gov is asked for every confirmed address, and for the card when one is required", async () => {
  const gov = "https://idp.int.identitysandbox.gov/", key = pair(), cfg = { ...config, signIn: { ...config.signIn, issuer: gov, requirePiv: true } };
  const settings = signInSettings(cfg, directory);
  let info, asked;
  const fetchStub = async url => {
    const at = new URL(url).pathname;
    const body = at.endsWith("openid-configuration") ? { issuer: gov, authorization_endpoint: `${gov}authorize`, token_endpoint: `${gov}token`, userinfo_endpoint: `${gov}userinfo`, jwks_uri: `${gov}certs` }
      : at === "/certs" ? { keys: [{ ...key.publicKey.export({ format: "jwk" }), kid: "g" }] } : at === "/userinfo" ? info
      : (() => { const b = `${encode({ alg: "RS256", kid: "g" })}.${encode({ iss: gov, sub: "s", aud: "servant:test", nonce: asked.get("nonce"), exp: Date.now() / 1000 + 60 })}`; return { access_token: "t", id_token: `${b}.${crypto.sign("RSA-SHA256", Buffer.from(b), key.privateKey).toString("base64url")}` }; })();
    return new Response(JSON.stringify(body));
  };
  const signIns = createSignIn({ fetch: fetchStub });
  const run = async given => {
    info = { sub: "s", email: "pat@home.example", email_verified: true, all_emails: ["pat@home.example", "pat@example.gov"], ...given };
    const s = await signIns.start({ client: "web" }, settings); asked = new URL(s.url).searchParams;
    return signIns.check({ ...s, done: (await signIns.callback(new URLSearchParams({ code: "c", state: asked.get("state") }), settings)).done });
  };
  assert.deepEqual((await run({ x509_presented: true })).emails, ["pat@example.gov"]);
  assert.equal(asked.get("scope"), "openid email all_emails x509");
  assert.equal(asked.get("acr_values"), "urn:acr.login.gov:auth-only http://idmanagement.gov/ns/assurance/aal/2?hspd12=true");
  for (const given of [{}, { x509_presented: false }, { x509_presented: "true" }]) await assert.rejects(run(given), e => e.code === "piv_required");
});

test("an invite still decides the role, needs the sign-in too, and is not swapped for another", async () => {
  const code = mod.createInvite({ name: "Ana Ruiz", role: "member" });
  assert.equal((await api("POST", "/v1/pair/preview", { code })).body.signInWith, "your work account");
  assert.equal((await join(undefined, undefined, code)).body.error.code, "sign_in_required");
  const open = await signIn({ email: "ana.ruiz@example.gov" });
  assert.equal((await join(open, undefined, code)).body.error.code, "sign_in_expired", "a sign-in belongs to the link it started from");
  const joined = await join(await signIn({ email: "ana.ruiz@example.gov" }, code), undefined, code);
  assert.equal(joined.body.user.name, "Ana Ruiz");
});

test("the server's own computer can always let people in, and a sign-in link joins an account to someone already here", async () => {
  const { code } = mod.ownerInvite({ name: "Pat Tester" });
  const owner = await join(undefined, undefined, code);
  assert.equal(owner.status, 201, "the first owner, before any provider works");
  assert.equal(owner.body.user.role, "owner");
  const back = mod.ownerInvite();
  assert.equal((await join(undefined, undefined, back.code)).body.user.id, owner.body.user.id, "and back in later");
  const link = (await api("POST", "/v1/sign-in-links", {}, owner.body.token)).body.code;
  assert.equal((await join(undefined, undefined, link)).body.error.code, "sign_in_required", "a link alone is not enough");
  const other = await finish(await signIn({ email: "jo.park@example.gov" }, link), link);
  assert.equal(other.body.error.code, "sign_in_mismatch");
  const linked = await join(await signIn({ email: "pat.tester@example.gov" }, link), undefined, link);
  assert.equal(linked.body.user.id, owner.body.user.id, JSON.stringify(linked.body));
  assert.equal((await join(await signIn({ email: "pat.tester@example.gov" }))).body.user.role, "owner", "after that the sign-in is enough");
});

test("someone taken off the team doesn't come back through the open link, and a reused address opens nothing", async () => {
  const sam = (await join(await signIn({ email: "sam@example.gov" }), "Sam Lee")).body.user;
  const reused = await finish(await signIn({ email: "sam@example.gov", sub: "someone-new" }));
  assert.equal(reused.body.error.code, "sign_in_changed");
  mod.mutateStateForTest(state => { state.users[sam.id].removedAt = Date.now(); });
  for (const code of ["", mod.joinLink().code]) assert.equal((await join(await signIn({ email: "sam@example.gov" }, code), "Sam Lee", code)).body.error.code, "person_removed");
  const invited = mod.createInvite({ name: "Sam Lee", role: "member" });
  const back = await join(await signIn({ email: "sam@example.gov" }, invited), undefined, invited);
  assert.equal(back.status, 201, JSON.stringify(back.body));
  assert.notEqual(back.body.user.id, sam.id);
  const unconfirmed = { a: { id: "a", email: "x@example.gov" } };
  assert.equal(personFor(unconfirmed, { issuer: "i", sub: "s", emails: ["x@example.gov"] }).person, null, "an address nobody confirmed matches nobody");
});

test("a changed password or a closed account at the provider signs the person out here, and nobody else can say so", async () => {
  const lee = await join(await signIn({ email: "lee@example.gov" }), "Lee Wong"), other = await join(await signIn({ email: "other@example.gov" }), "Other Person");
  const works = async who => (await api("GET", "/v1/me", undefined, who.body.token)).status === 200;
  const seconds = Math.floor(Date.now() / 1000), RISC = "https://schemas.openid.net/secevent/risc/event-type/", GOV = "https://schemas.login.gov/secevent/risc/event-type/";
  const event = (type, { claims = {}, header = {}, key = provider.keys[0], sub = "sub-lee@example.gov", iss = issuer } = {}) => {
    const text = `${encode({ alg: "RS256", typ: "secevent+jwt", kid: key.kid, ...header })}.${encode({ iss: issuer, iat: seconds, exp: seconds + 43200, jti: crypto.randomUUID(), aud: "https://team.example.gov/auth/push_notification", events: { [type]: { subject: { subject_type: "iss-sub", iss, sub } } }, ...claims })}`;
    return `${text}.${crypto.sign("RSA-SHA256", Buffer.from(text), key.privateKey).toString("base64url")}`;
  };
  const post = body => fetch(`${base}/auth/push_notification`, { method: "POST", headers: { "Content-Type": "application/secevent+jwt" }, body });
  const reset = `${GOV}password-reset`, error = console.error, said = []; console.error = (...a) => said.push(a.join(" "));
  try {
    for (const [body, why] of [
      ["hello", /isn't a signed event/], ["a.b.c", /isn't a signed event/], [event(reset, { key: { kid: "one", ...pair() } }), /signature is wrong/], [event(reset, { header: { alg: "none" } }), /RS256/], [event(reset, { header: { typ: "JWT" } }), /RS256/],
      [event(reset, { claims: { aud: "someone-else" } }), /another app/], [event(reset, { claims: { iss: "https://evil.example/" } }), /someone else/], [event(reset, { claims: { exp: 1000 } }), /too old/], [event(reset, { claims: { iat: seconds + 900 } }), /future/], [event(reset, { claims: { events: null } }), /names no event/],
    ]) { said.length = 0; const r = await post(body); assert.equal(r.status, 400, String(why)); assert.match(said.join(), why); }
    assert.equal((await post("x".repeat(70_000))).status, 413);
  } finally { console.error = error; }
  assert.ok(await works(lee), "none of that did anything");
  // These arrive and change nothing: another person's, an account named by another provider, and kinds that don't end a sign-in.
  for (const body of [event(reset, { sub: "sub-nobody" }), event(reset, { iss: "https://evil.example/" }), event(`${GOV}mfa-limit-account-locked`), event(`${RISC}recovery-activated`), event(`${RISC}constructor`), event(reset, { claims: { iat: seconds - 3600 } })]) assert.equal((await post(body)).status, 202);
  assert.ok(await works(lee));
  config.signIn.enabled = false;
  try { assert.equal((await post(event(reset))).status, 404, "nothing answers while sign-in is off"); } finally { delete config.signIn.enabled; }
  assert.ok(await works(lee));
  const store = createAccessTokens(path.join(directory, "access-tokens.db")), mine = store.create(lee.body.user.id, { name: "Work laptop" }), theirs = store.create(other.body.user.id, { name: "Work laptop" });
  const sent = event(reset, { claims: { iat: Math.floor(Date.now() / 1000) } }), done = await post(sent); assert.equal(done.status, 202); assert.equal(await done.text(), "");
  assert.ok(!(await works(lee)), "signed out"); assert.ok(await works(other), "only them");
  assert.equal(store.check(mine.token), null, "their access tokens too"); assert.ok(store.check(theirs.token));
  await new Promise(r => setTimeout(r, 1020));
  const again = await join(await signIn({ email: "lee@example.gov" })); assert.equal(again.body.user.id, lee.body.user.id, "and back in the usual way");
  assert.equal((await post(sent)).status, 202); assert.ok(await works(again), "the same event again doesn't sign them out of what came after");
  const chats = (await api("GET", "/v1/chats", undefined, again.body.token)).body.chats; assert.ok(chats.some(c => c.title === "Notices"), "and they are told why");
  for (const type of [`${RISC}account-disabled`, `${RISC}account-purged`]) { const r = await join(await signIn({ email: "lee@example.gov" })), now = Math.floor(Date.now() / 1000); assert.equal((await post(event(type, { claims: { iat: now, aud: "servant:test" } }))).status, 202); assert.ok(!(await works(r)), type); await new Promise(x => setTimeout(x, 1020)); }
});

test("a mistake in the settings closes the door and says so", () => {
  const at = signIn => signInSettings({ publicUrl: "https://team.example.gov", signIn }, directory), good = { ...config.signIn };
  assert.equal(at(undefined).on, false); assert.equal(at({ ...good, enabled: false }).on, false);
  assert.equal(at(good).problem, null);
  for (const [change, why] of [[{ issuer: "http://login.example" }, /issuer/], [{ clientId: "" }, /clientId/], [{ keyFile: "" }, /keyFile/], [{ allow: [] }, /allow is empty/], [{ requirePiv: "yes" }, /requirePiv/], [{ requirePiv: true }, /only with Login\.gov/]]) {
    const s = at({ ...good, ...change }); assert.ok(s.on); assert.match(s.problem, why);
  }
  assert.match(signInWarning({ publicUrl: "https://team.example.gov", signIn: { ...good, keyFile: "missing.pem" } }, directory), /can't be read \(ENOENT\)/);
  assert.equal(signInWarning({ publicUrl: "https://team.example.gov", signIn: good }, directory), null);
  assert.equal(signInWarning({}, directory), null);
  assert.match(mod.pairLink("", config), /^servant:\/\/pair\?key=/);
});
