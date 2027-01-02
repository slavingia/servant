// Signing in with Login.gov, or another OpenID Connect provider (docs/login-gov.md). Off unless config.json has:
//   signIn: { issuer, clientId, keyFile, allow: ["example.gov", "pat@contractor.example"], name?, requirePiv?, acrValues? }
// The app never sees the provider's tokens. It asks for a sign-in, keeps a secret, and sends the person to the
// provider. They come back to /auth/callback, which hands a one-time value to the device they are on. Joining needs
// both the secret and that value, so a sign-in link sent to someone else signs nobody in.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { emailAllowed, normalizeEmail } from "./email-verify.mjs";

export const CALLBACK_PATH = "/auth/callback";
export const EVENTS_PATH = "/auth/push_notification";
// What ends every sign-in of the person's here, and why, in words for them. Login.gov sends more kinds: a wrong code
// typed too often is not one of these, or anyone who knows an address could sign its owner out.
const ENDS = { "password-reset": "the password was changed", "account-disabled": "the account was suspended", "account-purged": "the account was deleted" };
const AWAY_MS = 60 * 60 * 1000; // long enough to make a new account at the provider
const BACK_MS = 15 * 60 * 1000; // to agree to the terms and join, once back
const MAX_FLOWS = 5000;
const MAX_STARTS_PER_IP = 200; // at once: a whole office can share one address
const METADATA_MS = 60 * 60 * 1000;
const KEY_REFRESH_MS = 60 * 1000;
const SKEW_S = 60;
const FETCH_MS = 10_000;
const MAX_RESPONSE = 256 * 1024;
const ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
const PIV_ACR = "http://idmanagement.gov/ns/assurance/aal/2?hspd12=true";

const problem = (status, code, message) => Object.assign(new Error(message), { status, code });
const random = () => crypto.randomBytes(32).toString("base64url");
const hash = value => crypto.createHash("sha256").update(String(value)).digest();
const same = (value, hashed) => !!hashed && crypto.timingSafeEqual(hash(value), hashed);
const text = value => typeof value === "string" ? value.trim() : "";

function secureUrl(value) {
  try {
    const url = new URL(value);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    return !url.username && !url.password && (url.protocol === "https:" || (url.protocol === "http:" && loopback)) ? url : null;
  } catch { return null; }
}
const isLoginGov = issuer => /(^|\.)(login\.gov|identitysandbox\.gov)$/.test(secureUrl(issuer)?.hostname || "");

/** The settings as they are used. `on` with a `problem` refuses everyone: a mistake here never opens the door. */
export function signInSettings(cfg = {}, dir = ".") {
  const set = cfg.signIn;
  if (set === undefined || set === null || set === false || set?.enabled === false) return { on: false, problem: null, name: "", allow: [] };
  const issuer = text(set.issuer), loginGov = isLoginGov(issuer);
  const allow = (Array.isArray(set.allow) ? set.allow : []).map(a => text(a).toLowerCase().replace(/^@/, "")).filter(Boolean);
  const keyFile = text(set.keyFile) && path.resolve(dir, text(set.keyFile));
  const requirePiv = set.requirePiv === true;
  const wrong = !secureUrl(issuer) ? "signIn.issuer must be an https address"
    : !text(set.clientId) ? "signIn.clientId is missing"
    : !keyFile ? "signIn.keyFile is missing"
    : !secureUrl(cfg.publicUrl) ? "publicUrl must be an https address"
    : !allow.length ? "signIn.allow is empty, so no email address is allowed"
    : set.requirePiv !== undefined && typeof set.requirePiv !== "boolean" ? "signIn.requirePiv must be true or false"
    : requirePiv && !loginGov ? "signIn.requirePiv works only with Login.gov"
    : null;
  return {
    on: true, problem: wrong, issuer, loginGov, clientId: text(set.clientId), keyFile, allow, requirePiv,
    name: text(set.name).slice(0, 40) || (loginGov ? "Login.gov" : "your work account"),
    acrValues: text(set.acrValues) || (loginGov ? ["urn:acr.login.gov:auth-only", ...(requirePiv ? [PIV_ACR] : [])].join(" ") : ""),
    eventsUri: wrong ? "" : `${String(cfg.publicUrl).replace(/\/+$/, "")}${EVENTS_PATH}`,
    redirectUri: wrong ? "" : `${String(cfg.publicUrl).replace(/\/+$/, "")}${CALLBACK_PATH}`,
  };
}

/** The startup warning for settings that can't work, or null. */
export function signInWarning(cfg, dir) {
  const s = signInSettings(cfg, dir);
  let why = s.problem;
  if (s.on && !why) { try { readKey(s.keyFile); } catch (error) { why = error.message; } }
  return why ? `[servant] signIn is set but can't be used: ${why}. Nobody can join until it is fixed. People already signed in are not affected` : null;
}

/** An entry is a domain (with its subdomains) or one whole address. */
export function signInAllowed(email, allow) {
  return allow.includes(email) || emailAllowed(email, allow.filter(a => !a.includes("@")));
}

function readKey(file) {
  let key;
  try { key = crypto.createPrivateKey(fs.readFileSync(file)); } catch (error) { throw new Error(`signIn.keyFile can't be read (${error.code || "not a private key"})`, { cause: error }); }
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) throw new Error("signIn.keyFile must be an RSA key of at least 2048 bits");
  return key;
}

const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
function signJwt(claims, key) {
  const body = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}`;
  return `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}

export function createSignIn({ now = Date.now, fetch: request = (...args) => globalThis.fetch(...args), log = (...said) => console.error(...said) } = {}) {
  const flows = new Map(); // id -> { secret, state, nonce, client, inviteKey, ip, expiresAt, started, done?, result? }
  const states = new Map(); // hash of state -> id
  const metadata = new Map(); // issuer -> { value, at }
  const keySets = new Map(); // jwks address -> { keys, at }

  const forget = id => { const flow = flows.get(id); if (flow) { states.delete(flow.state); flows.delete(id); } };
  const sweep = () => { for (const [id, flow] of flows) if (flow.expiresAt < now()) forget(id); };

  async function json(url, options = {}) {
    if (!secureUrl(url)) throw new Error("the provider gave an address that isn't https");
    const res = await request(url, { ...options, redirect: "error", signal: AbortSignal.timeout(FETCH_MS) });
    const body = await res.text();
    if (body.length > MAX_RESPONSE) throw new Error(`${new URL(url).pathname} answered with too much`);
    // The body of a refusal can name the request: only the status is kept.
    if (!res.ok) throw new Error(`${new URL(url).pathname} answered ${res.status}`);
    return JSON.parse(body);
  }
  async function discover(issuer) {
    const held = metadata.get(issuer);
    if (held && now() - held.at < METADATA_MS) return held.value;
    const value = await json(`${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`);
    const bare = s => String(s || "").replace(/\/+$/, "");
    if (bare(value.issuer) !== bare(issuer)) throw new Error("the provider's own name doesn't match signIn.issuer");
    for (const field of ["authorization_endpoint", "token_endpoint", "userinfo_endpoint", "jwks_uri"]) if (!secureUrl(value[field])) throw new Error(`the provider has no usable ${field}`);
    metadata.set(issuer, { value, at: now() });
    return value;
  }
  // Providers change their keys: one that isn't known here is looked up again, at most once a minute.
  async function signingKey(uri, kid) {
    const pick = set => {
      const usable = set.keys.filter(k => k.kty === "RSA" && (!k.use || k.use === "sig") && (!k.alg || k.alg === "RS256"));
      return kid === undefined ? (usable.length === 1 ? usable[0] : undefined) : usable.find(k => k.kid === kid);
    };
    let held = keySets.get(uri);
    let found = held && now() - held.at < METADATA_MS ? pick(held) : undefined;
    if (!found && (!held || now() - held.at >= KEY_REFRESH_MS)) {
      const set = await json(uri);
      held = { keys: Array.isArray(set.keys) ? set.keys : [], at: now() };
      keySets.set(uri, held);
      found = pick(held);
    }
    if (!found) throw new Error("the token is signed with a key the provider doesn't list");
    return crypto.createPublicKey({ key: found, format: "jwk" });
  }
  // Something happened to an account at the provider (a Security Event Token, RFC 8417 and 8935).
  // Returns [{ issuer, sub, kind, why, at }], the sign-ins that end, and throws when the provider didn't send it.
  async function events(token, settings) {
    const parts = String(token || "").trim().split(".");
    let header, claims;
    // What was sent is never in the message: anyone can send something here, and the message is logged.
    try { [header, claims] = parts.slice(0, 2).map(p => JSON.parse(Buffer.from(p, "base64url").toString("utf8"))); } catch {}
    if (parts.length !== 3 || !header || !claims) throw new Error("it isn't a signed event");
    // The same keys sign ID tokens: only this type is an event.
    if (header.alg !== "RS256" || header.typ !== "secevent+jwt") throw new Error("it isn't an event signed with RS256");
    const meta = await discover(settings.issuer);
    if (!crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), await signingKey(meta.jwks_uri, header.kid), Buffer.from(parts[2], "base64url"))) throw new Error("its signature is wrong");
    const bare = s => String(s || "").replace(/\/+$/, ""), ours = bare(meta.issuer), seconds = now() / 1000;
    if (bare(claims.iss) !== ours) throw new Error("it is from someone else");
    if (![claims.aud].flat().some(a => a === settings.clientId || a === settings.eventsUri)) throw new Error("it is for another app");
    if (!Number.isFinite(claims.iat) || claims.iat - SKEW_S > seconds || (claims.exp !== undefined && !(claims.exp + SKEW_S > seconds))) throw new Error("it is too old, or from the future");
    if (!claims.events || typeof claims.events !== "object") throw new Error("it names no event");
    return Object.entries(claims.events).flatMap(([type, event]) => {
      const kind = type.split("/event-type/")[1], subject = event?.subject;
      return Object.hasOwn(ENDS, kind ?? "") && bare(subject?.iss) === ours && text(subject?.sub) ? [{ issuer: meta.issuer, sub: subject.sub, kind, why: ENDS[kind], at: claims.iat * 1000 + 999 }] : [];
    });
  }
  async function idToken(token, { meta, settings, nonce, accessToken }) {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) throw new Error("there is no ID token");
    const [header, claims] = parts.slice(0, 2).map(p => JSON.parse(Buffer.from(p, "base64url").toString("utf8")));
    if (header.alg !== "RS256") throw new Error("the ID token isn't signed with RS256");
    const key = await signingKey(meta.jwks_uri, header.kid);
    if (!crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"))) throw new Error("the ID token's signature is wrong");
    const seconds = now() / 1000, audience = [claims.aud].flat();
    if (claims.iss !== meta.issuer) throw new Error("the ID token is from someone else");
    if (!audience.includes(settings.clientId) || (audience.length > 1 && claims.azp !== settings.clientId)) throw new Error("the ID token is for another app");
    if (!Number.isFinite(claims.exp) || claims.exp + SKEW_S <= seconds) throw new Error("the ID token expired");
    if (Number.isFinite(claims.nbf) && claims.nbf - SKEW_S > seconds) throw new Error("the ID token isn't valid yet");
    if (claims.nonce !== nonce) throw new Error("the ID token is for another sign-in");
    if (claims.at_hash !== undefined && claims.at_hash !== hash(accessToken).subarray(0, 16).toString("base64url")) throw new Error("the ID token is for another access token");
    if (!text(claims.sub)) throw new Error("the ID token names nobody");
    return claims;
  }

  // Who signed in: { issuer, sub, email, emails }. `emails` are the confirmed addresses this server allows.
  async function identify(code, flow, settings) {
    const meta = await discover(settings.issuer);
    const seconds = Math.floor(now() / 1000);
    const assertion = signJwt({ iss: settings.clientId, sub: settings.clientId, aud: meta.token_endpoint, jti: random(), iat: seconds, exp: seconds + 240 }, readKey(settings.keyFile));
    const tokens = await json(meta.token_endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: settings.redirectUri, client_assertion_type: ASSERTION_TYPE, client_assertion: assertion }).toString() });
    if (!text(tokens.access_token)) throw new Error("there is no access token");
    const claims = await idToken(tokens.id_token, { meta, settings, nonce: flow.nonce, accessToken: tokens.access_token });
    const info = await json(meta.userinfo_endpoint, { headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: "application/json" } });
    if (info.sub !== claims.sub) throw new Error("the account details are for someone else");
    // The person can edit the address that asked for a card, so what was presented is what counts.
    if (settings.requirePiv && info.x509_presented !== true) throw problem(403, "piv_required", `Use your PIV or CAC card when you sign in to ${settings.name}`);
    // all_emails lists only confirmed addresses at Login.gov. Nothing promises that of another provider.
    const given = [...(info.email_verified === true ? [info.email] : []), ...(settings.loginGov && Array.isArray(info.all_emails) ? info.all_emails : [])];
    const emails = [...new Set(given.map(normalizeEmail).filter(e => e && signInAllowed(e, settings.allow)))];
    if (!emails.length) throw problem(403, "email_not_allowed", `Your ${settings.name} account has no email address this team accepts. Add your work email to it, then sign in again`);
    return { issuer: meta.issuer, sub: claims.sub, email: emails[0], emails };
  }

  return {
    events,
    /** For the app: where to send the person, and what to keep. */
    async start({ client, inviteKey = null, ip = "" }, settings) {
      if (settings.problem) throw problem(503, "sign_in_unavailable", `Signing in with ${settings.name} isn't set up correctly. Tell the person who runs this server`);
      sweep();
      let mine = 0;
      for (const flow of flows.values()) if (flow.ip === ip) mine++;
      if (flows.size >= MAX_FLOWS || mine >= MAX_STARTS_PER_IP) throw problem(429, "rate_limited", "Too many tries. Wait ten minutes");
      let meta;
      try { readKey(settings.keyFile); meta = await discover(settings.issuer); } catch (error) {
        log("[servant] sign-in could not start:", error?.message || error);
        throw problem(502, "sign_in_unavailable", `Couldn't reach ${settings.name}. Try again in a few minutes`);
      }
      const id = random(), secret = random(), state = random(), nonce = random();
      const stateKey = hash(state).toString("hex");
      flows.set(id, { secret: hash(secret), state: stateKey, nonce, client: client === "web" ? "web" : "app", inviteKey, ip, expiresAt: now() + AWAY_MS, started: false });
      states.set(stateKey, id);
      const url = new URL(meta.authorization_endpoint);
      const scope = ["openid", "email", ...(settings.loginGov ? ["all_emails"] : []), ...(settings.requirePiv ? ["x509"] : [])].join(" ");
      for (const [name, value] of Object.entries({ client_id: settings.clientId, response_type: "code", redirect_uri: settings.redirectUri, scope, state, nonce, prompt: "select_account", ...(settings.acrValues ? { acr_values: settings.acrValues } : {}) })) url.searchParams.set(name, value);
      return { id, secret, url: url.href, expiresInSeconds: AWAY_MS / 1000 };
    },
    /** The provider sent the person back. Returns what to hand to this device, or null for a sign-in not known here. */
    async callback(params, settings) {
      sweep();
      const id = states.get(hash(params.get("state") || "").toString("hex"));
      const flow = id && flows.get(id);
      if (!flow || flow.started) return null;
      flow.started = true;
      try {
        if (!settings.on || settings.problem) throw problem(503, "sign_in_unavailable", "Signing in isn't set up correctly. Tell the person who runs this server");
        if (params.get("error") === "access_denied") throw problem(403, "sign_in_cancelled", `You left ${settings.name} before signing in`);
        if (!params.get("code")) throw new Error("the provider sent no code");
        flow.result = { identity: await identify(params.get("code"), flow, settings) };
      } catch (error) {
        if (!error.status) log("[servant] sign-in failed:", error?.message || error);
        flow.result = { error: error.status ? error : problem(502, "sign_in_failed", `${settings.name || "The sign-in"} didn't confirm who you are. Try again`) };
      }
      const done = random();
      flow.done = hash(done);
      flow.expiresAt = now() + BACK_MS;
      return { done, client: flow.client };
    },
    /** Who signed in, for the device that started it and was come back to. Works until `consume`, so a missing name doesn't cost a sign-in. */
    check({ id, secret, done } = {}, inviteKey = null) {
      sweep();
      const flow = flows.get(String(id || ""));
      if (!flow || !flow.result || !same(secret, flow.secret) || !same(done, flow.done) || flow.inviteKey !== inviteKey) throw problem(403, "sign_in_expired", "That sign-in expired or was already used. Sign in again");
      if (flow.result.error) { forget(String(id)); throw flow.result.error; }
      return flow.result.identity;
    },
    consume(id) { forget(String(id || "")); },
  };
}

/** Whose account this is: the one joined to it before, then the one with a confirmed email of theirs. */
export function personFor(users, identity) {
  const people = Object.values(users);
  const linked = u => u.signIn?.issuer === identity.issuer && u.signIn.sub === identity.sub;
  const mailed = u => !!u.emailVerifiedAt && identity.emails.includes(normalizeEmail(u.email));
  const here = people.filter(u => !u.removedAt);
  const person = here.find(linked) || here.find(mailed) || null;
  // An address can be given to someone new. It never opens an account that another sign-in already belongs to.
  if (person?.signIn && !linked(person)) throw problem(403, "sign_in_changed", "Your email belongs to someone who signs in with a different account. Ask the person who runs this server to reset it");
  return { person, removed: !person && people.some(u => u.removedAt && (linked(u) || mailed(u))) };
}
