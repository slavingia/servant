import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createBroker, eventStream, pushedRefs, toBedrock } from "./broker.mjs";
import { clientAddress, createGate, createWho, keyAddress } from "./gate.mjs";
import { agentHome, configure, doorOf, problems, projectsOf } from "./settings.mjs";
import { roleCredentials, sign } from "./sign.mjs";
import { frame } from "./stand-ins.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname), example = JSON.parse(fs.readFileSync(path.join(HERE, "team.example.json"), "utf8"));
const listen = (t, server) => new Promise(resolve => server.listen(0, "127.0.0.1", () => { t.after(() => { server.closeAllConnections?.(); server.close(); }); resolve(`http://127.0.0.1:${server.address().port}`); }));
const quiet = { log() {}, warn() {}, error() {} };

test("requests are signed as AWS says, with the path encoded twice", () => {
  const credentials = { id: "AKIDEXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" }, now = new Date("2015-08-30T12:36:00Z");
  // AWS's own example ("get-vanilla" in the Signature Version 4 test suite).
  assert.match(sign({ method: "GET", url: new URL("https://example.amazonaws.com/"), service: "service", region: "us-east-1", credentials, now }).authorization, /Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31$/);
  // What botocore signs for a model with a colon in its name.
  const signed = sign({ method: "POST", url: new URL(`https://bedrock-runtime.us-east-1.amazonaws.com/model/${encodeURIComponent("us.anthropic.claude-example-v1:0")}/invoke`), headers: { "content-type": "application/json" }, body: "{}", service: "bedrock", region: "us-east-1", credentials: { ...credentials, token: "session" }, now });
  assert.match(signed.authorization, /Signature=2bf8c2304e6b17b4bbf0c642afb1e4207cea758783877f2530aba7404165dd1e$/); assert.equal(signed["x-amz-security-token"], "session");
});

test("the role's credentials come through IMDSv2, are kept, and are asked for again before they end", async () => {
  let asked = 0, life = 3_600_000;
  const fetchImpl = async (url, { method, headers }) => {
    if (url.endsWith("/api/token")) { assert.equal(method, "PUT"); return new Response("tok"); }
    assert.equal(headers["X-aws-ec2-metadata-token"], "tok");
    if (url.endsWith("/security-credentials/")) return new Response("role-name\n");
    asked++; return Response.json({ AccessKeyId: `A${asked}`, SecretAccessKey: "s", Token: "t", Expiration: new Date(Date.now() + life).toISOString() });
  };
  const get = roleCredentials({ fetchImpl });
  assert.equal((await get()).id, "A1"); assert.equal((await get()).id, "A1");
  life = 60_000; const soon = roleCredentials({ fetchImpl }); await soon(); await soon(); assert.equal(asked, 3);
});

test("a request is put in Bedrock's shape and its event stream is read, however it is cut up", () => {
  const body = toBedrock({ model: "m", stream: true, max_tokens: 9, cache_control: { type: "ephemeral" }, messages: [{ role: "user", content: "hi" }] });
  assert.deepEqual(body, { anthropic_version: "bedrock-2023-05-31", max_tokens: 9, messages: [{ role: "user", content: [{ type: "text", text: "hi", cache_control: { type: "ephemeral" } }] }] });
  const events = [{ type: "message_start" }, { type: "content_block_delta", delta: { text: "é" } }], bytes = Buffer.concat([...events.map(e => frame(e)), frame({ message: "slow down" }, "throttlingException")]);
  for (const size of [1, 7, bytes.length]) { const feed = eventStream(), got = []; for (let at = 0; at < bytes.length; at += size) got.push(...feed(bytes.subarray(at, at + size))); assert.deepEqual(got, [...events, { type: "error", error: { type: "rate_limit_error", message: "slow down" } }]); }
});

test("the broker asks for the team's model only, signed with the role, and only the team's repository", async t => {
  const seen = [];
  const upstream = await listen(t, http.createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    seen.push({ url: req.url, headers: req.headers, body });
    if (req.url.endsWith("/invoke-with-response-stream")) { res.writeHead(200); return res.end(frame({ type: "message_stop" })); }
    if (req.url.endsWith("/invoke")) { res.writeHead(400, { "x-amzn-errortype": "ValidationException" }); return res.end('{"message":"no such thing"}'); }
    res.end("ok");
  }));
  const at = await listen(t, createBroker({ model: "us.anthropic.claude-x", region: "us-east-1", bedrock: upstream, credentials: async () => ({ id: "AKID", secret: "shh-secret", token: "tok" }), githubToken: async () => "gh-secret", repos: ["example-org/example-app"], github: upstream, api: `${upstream}/api`, log: quiet }));
  const ask = body => fetch(`${at}/model/v1/messages`, { method: "POST", headers: { "x-api-key": "held-by-the-server" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }], ...body }) });
  assert.equal(await (await ask({ model: "us.anthropic.claude-x", stream: true })).text(), 'event: message_stop\ndata: {"type":"message_stop"}\n\n');
  assert.match(seen[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKID\/\d+\/us-east-1\/bedrock\//); assert.equal("x-api-key" in seen[0].headers, false); assert.doesNotMatch(JSON.stringify(seen), /shh-secret/);
  const no = await ask({ model: "us.anthropic.claude-x" }); assert.equal(no.status, 400); assert.equal((await no.json()).error.message, "no such thing");
  assert.equal((await ask({ model: "us.anthropic.claude-other" })).status, 403);
  assert.equal((await fetch(`${at}/github/example-org/other/info/refs?service=git-upload-pack`)).status, 404);
  assert.equal((await fetch(`${at}/github/Example-Org/example-app/info/refs?service=git-upload-pack`)).status, 200);
  assert.equal(Buffer.from(seen.at(-1).headers.authorization.slice(6), "base64").toString(), "x-access-token:gh-secret");
  const line = ref => { const text = `${"0".repeat(40)} ${"a".repeat(40)} ${ref}\0 report-status`; return `${(text.length + 4).toString(16).padStart(4, "0")}${text}`; };
  const push = (...refs) => fetch(`${at}/github/example-org/example-app/git-receive-pack`, { method: "POST", body: `${refs.map(line).join("")}0000PACK` });
  assert.equal((await push("refs/heads/live/0123456789")).status, 200);
  for (const refs of [["refs/heads/main"], ["refs/heads/live/0123456789", "refs/heads/main"], ["refs/tags/v1"], ["refs/heads/live/../main"]]) assert.equal((await push(...refs)).status, 403, refs.join());
  assert.equal(pushedRefs(Buffer.from("00")), null); assert.equal(pushedRefs(Buffer.from("zzzz")), false);
});

test("the gate lets in the named people the load balancer signed for, and nobody else", async t => {
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }), other = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }), us = "arn:aws:elasticloadbalancing:us-east-1:111122223333:loadbalancer/app/servant-example/1";
  const token = (claims = {}, header = {}, key = pair.privateKey) => {
    const part = o => Buffer.from(JSON.stringify(o)).toString("base64"), text = `${part({ alg: "ES256", kid: "11111111-aaaa", signer: us, exp: Date.now() / 1000 + 60, ...header })}.${part({ email: "Pat.Tester@example.gov", email_verified: "true", ...claims })}`;
    return `${text}.${crypto.sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64")}`;
  };
  const seen = [], upstream = http.createServer((req, res) => { seen.push(req); if (req.url === "/some/screen") res.writeHead(404); res.end("servant"); });
  await listen(t, upstream);
  const who = createWho({ loadBalancer: us, region: "us-east-1", fetchImpl: async url => { assert.equal(url, "https://public-keys.auth.elb.us-east-1.amazonaws.com/11111111-aaaa"); return new Response(pair.publicKey.export({ type: "spki", format: "pem" })); } });
  const web = fs.mkdtempSync(path.join(os.tmpdir(), "gate-")); t.after(() => fs.rmSync(web, { recursive: true })); fs.writeFileSync(path.join(web, "index.html"), "the app");
  const at = await listen(t, createGate({ who, people: () => ["pat.tester@example.gov"], web, upstreamPort: upstream.address().port, log: quiet }));
  const get = (route, data, headers = {}) => fetch(at + route, { headers: { ...(data ? { "x-amzn-oidc-data": data } : {}), ...headers } });
  assert.equal(await (await get("/v1/server", token())).text(), "servant");
  for (const [why, data] of Object.entries({ nothing: "", nonsense: "a.b.c", "another key": token({}, {}, other.privateKey), "another load balancer": token({}, { signer: `${us}2` }), expired: token({}, { exp: 1 }), "no algorithm": token({}, { alg: "none" }), stranger: token({ email: "someone@example.gov" }), "an unconfirmed address": token({ email_verified: "false" }) })) {
    for (const route of ["/v1/server", "/", "/p/abc/", "/l/short/"]) assert.equal((await get(route, data)).status, 403, `${why} ${route}`);
  }
  assert.equal((await (await get("/v1/server")).json()).error.code, "sign_in_again");
  assert.equal((await get(`/l/${"a".repeat(32)}/`)).status, 200, "a preview's own token is Servant's to check");
  for (const route of ["/", "/?chat=1"]) assert.equal(await (await get(route, token())).text(), "the app", "the address by itself is the app");
  for (const route of ["/?code=abc", "/?__l=abc"]) assert.equal(await (await get(route, token())).text(), "servant", "an invite and a preview are Servant's");
  assert.equal((await get(`/l/${"a".repeat(32)}/../../v1/server`)).status, 403);
  assert.equal(await (await get("/some/screen", token())).text(), "the app"); assert.equal((await get("/admin/x", token())).status, 404);
  await get("/v1/x", token(), { cookie: "AWSELBAuthSessionCookie-0=abc; theme=dark", "x-forwarded-for": "6.6.6.6, 198.51.100.7", "x-servant-admin": "1" });
  const passed = seen.at(-1).headers; assert.equal(passed.cookie, "theme=dark"); assert.equal(passed["cf-connecting-ip"], "198.51.100.7"); assert.equal(passed["x-servant-admin"], undefined); assert.equal(passed["x-amzn-oidc-data"], undefined);
  assert.equal(clientAddress({ headers: {}, socket: { remoteAddress: "10.0.0.1" } }), "10.0.0.1");
  assert.match(keyAddress("us-gov-west-1", "k"), /^https:\/\/s3-us-gov-west-1\.amazonaws\.com\//);
});

const LOGIN = { issuer: "https://idp.int.identitysandbox.gov/", clientId: "urn:gov:gsa:openidconnect.profiles:sp:sso:example:servant" };
test("Cognito is off only while Servant's own sign-in is whole, in the team file, the gate and the template alike", async t => {
  assert.equal(doorOf(example), "cognito"); assert.equal(doorOf({ ...example, signIn: LOGIN }), "servant"); assert.deepEqual(problems({ ...example, signIn: LOGIN }), []);
  for (const [signIn, said] of [[{ ...LOGIN, issuer: "http://login.example" }, /issuer/], [{ issuer: LOGIN.issuer }, /clientId/], [{ ...LOGIN, allow: [] }, /allow is empty/], [{ ...LOGIN, requirePiv: "yes" }, /requirePiv/], [{}, /issuer/], [[], /an object/], [null, /an object/], [true, /an object/]]) {
    assert.equal(doorOf({ ...example, signIn }), "cognito", JSON.stringify(signIn)); assert.match(problems({ ...example, signIn }).join(), said);
  }
  // "enabled": false would turn Servant's off; with the gate already open, nobody would be asked.
  assert.equal(doorOf({ ...example, signIn: { ...LOGIN, enabled: false } }), "cognito"); assert.match(problems({ ...example, signIn: { ...LOGIN, enabled: false } }).join(), /take "signIn" out/);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "door-")); t.after(() => fs.rmSync(data, { recursive: true }));
  const run = team => { configure({ team, publicUrl: "https://servant.example.gov", data, memoryGb: 16 }); return JSON.parse(fs.readFileSync(path.join(data, "config.json"), "utf8")).signIn; };
  assert.deepEqual(run({ ...example, signIn: LOGIN }), { ...LOGIN, allow: example.people, keyFile: "sign-in.pem" }, "the people on the list, unless it says otherwise");
  assert.deepEqual(run({ ...example, signIn: { ...LOGIN, allow: ["example.gov"] } }).allow, ["example.gov"]); assert.equal(run(example), undefined, "and it goes when the team file drops it");

  const seen = [], upstream = http.createServer((req, res) => { seen.push(req); res.end("servant"); }); await listen(t, upstream);
  const at = await listen(t, createGate({ who: async () => "", people: () => [], named: false, web: data, upstreamPort: upstream.address().port, log: quiet }));
  for (const route of ["/v1/server", "/auth/callback?state=x", "/join"]) assert.equal((await fetch(at + route)).status, 200, route);
  assert.equal((await fetch(`${at}/admin/people/remove`, { method: "POST" })).status, 404, "administration stays closed");
  await fetch(`${at}/v1/x`, { headers: { "x-servant-admin": "1", "cf-connecting-ip": "127.0.0.1", "x-forwarded-for": "198.51.100.7" } }); assert.equal(seen.at(-1).headers["x-servant-admin"], undefined); assert.equal(seen.at(-1).headers["cf-connecting-ip"], "198.51.100.7");

  const template = fs.readFileSync(path.join(HERE, "template.yaml"), "utf8");
  assert.match(template, /  SignIn: \{ Type: String, Default: cognito, AllowedValues: \[cognito, servant\]/); assert.match(template, /  QuietRule:\n    Type: [\w:]+\n    Condition: AsksCognito\n/); assert.match(template, /- Fn::If:\n            - AsksCognito\n            - Type: authenticate-cognito/);
  assert.doesNotMatch(template.split("  UserPool:\n")[1].split("  # ----- the front door")[0], /Condition: AsksCognito/, "the pool stays, so going back needs no new passwords");
});

test("the team file is checked in plain words, and becomes Servant's settings without undoing what was done in the app", t => {
  assert.deepEqual(problems(example), []);
  for (const [change, said] of [[{ people: [] }, /"people"/], [{ people: ["a.b@example.gov", "ab@example.gov"] }, /dots/], [{ model: "global.anthropic.claude-x" }, /United States/], [{ certificateArn: "arn:x" }, /either/], [{ stack: "Bad Name" }, /"stack"/], [{ token: "x" }, /doesn't belong/], [{ name: 'a"b' }, /"name"/]]) assert.match(problems({ ...example, ...change }).join("\n"), said);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "settings-")); t.after(() => fs.rmSync(data, { recursive: true }));
  const read = name => JSON.parse(fs.readFileSync(path.join(data, name), "utf8")), run = team => configure({ team, publicUrl: "https://servant.example.gov", data, memoryGb: 15.4 });
  run(example); assert.equal(read("config.json").livePrototypes.max, 3); assert.equal(read("config.json").publicUrl, "https://servant.example.gov"); assert.deepEqual(read("projects.json").projects[0].access, { merge: [], write: ["*"], read: [] });
  const all = read("projects.json"); all.projects[0].owners = ["usr_pat"]; all.projects.push({ id: "theirs", name: "Made in the app" }); fs.writeFileSync(path.join(data, "projects.json"), JSON.stringify(all));
  fs.writeFileSync(path.join(data, "config.json"), JSON.stringify({ ...read("config.json"), banner: "Hello", linkWarning: "kept" }));
  run({ ...example, name: "New name" }); assert.equal(read("config.json").banner, "Hello"); assert.equal(read("config.json").linkWarning, "kept", "what an owner set stays"); assert.equal(read("config.json").name, "New name"); assert.deepEqual(read("projects.json").projects.map(p => p.id), ["example-app", "theirs"]); assert.deepEqual(read("projects.json").projects[0].owners, ["usr_pat"]);
  assert.equal(agentHome(example).config.model, example.model);
  assert.match(agentHome(example).soul, /one agent everyone[\s\S]*users\/[\s\S]*A chat can be private/);
  assert.match(fs.readFileSync(new URL("./units/servant.service", import.meta.url), "utf8"), /^Environment=SERVANT_AGENT_USER=team$/m);
  // The guard is somewhere that user can read, and no command starts if it can't be.
  assert.match(fs.readFileSync(new URL("./units/servant.service", import.meta.url), "utf8"), /^Environment=SERVANT_GUARD_DIR=\/srv\/servant\/guard$/m);
  assert.match(fs.readFileSync(new URL("./install.sh", import.meta.url), "utf8"), /^install -d -o servant -g servant -m 0755 \/srv\/servant\/guard$/m);
  assert.match(fs.readFileSync(new URL("./bin/as-person", import.meta.url), "utf8"), /if "BASH_ENV" in env and not os\.access\(env\["BASH_ENV"\], os\.R_OK\):\n\s+stop\(/);
});

// A stand-in for the aws command: what deploy.sh asks for, and nothing that exists.
test("a team can have several projects, and each is set up, checked and named", t => {
  const other = { id: "other-app", name: "Other app", repo: "example-org/other-app" }, team = { ...example, projects: [other] };
  assert.deepEqual(problems(team), []); assert.deepEqual(projectsOf(team).map(p => p.id), ["example-app", "other-app"]); assert.deepEqual(projectsOf({}), []);
  assert.deepEqual(problems({ ...team, project: undefined }), []);
  assert.match(problems({ ...example, projects: [{ ...other, repo: "nowhere" }] }).join(), /project.repo/); assert.match(problems({ ...example, projects: [{ ...other, token: "x" }] }).join(), /"token" doesn't belong/);
  assert.match(problems({ ...example, projects: [{ ...other, id: example.project.id }] }).join(), /same "id"/); assert.match(problems({ ...example, projects: {} }).join(), /a list/); assert.match(problems({ ...example, projects: [null] }).join(), /an object/);
  assert.match(agentHome(team).soul, /Example app and Other app/);
  assert.deepEqual(problems({ ...team, ruby: "3.4.10" }), []); for (const ruby of ["3.4", "latest", "3.4.10; reboot", 3]) assert.match(problems({ ...team, ruby }).join(), /a whole version/);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "projects-")); t.after(() => fs.rmSync(data, { recursive: true }));
  configure({ team, publicUrl: "https://servant.example.gov", data, memoryGb: 16 }); configure({ team, publicUrl: "https://servant.example.gov", data, memoryGb: 16 });
  const made = JSON.parse(fs.readFileSync(path.join(data, "projects.json"), "utf8")).projects;
  assert.deepEqual(made.map(p => [p.id, p.path, p.workflow, !!p.live]), [["example-app", "/srv/servant/repos/example-app", "pr", true], ["other-app", "/srv/servant/repos/other-app", "pr", false]]);
});

test("no loop in the template has the name of a parameter or a resource, which CloudFormation refuses and cfn-lint doesn't", () => {
  const template = fs.readFileSync(new URL("./template.yaml", import.meta.url), "utf8");
  const loops = [...template.matchAll(/Fn::ForEach::(\w+):/g)].map(m => m[1]), names = new Set([...template.matchAll(/^  (\w+):/gm)].map(m => m[1]));
  assert.ok(loops.length && names.has("People"));
  assert.deepEqual(loops.filter(name => names.has(name)), []);
});

test("deploy.sh shows what would change and asks before it does anything, and never prints or passes the GitHub token", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-")); t.after(() => fs.rmSync(dir, { recursive: true }));
  const team = path.join(dir, "team.json"), log = path.join(dir, "log"); fs.writeFileSync(team, JSON.stringify(example)); fs.writeFileSync(log, "");
  fs.writeFileSync(path.join(dir, "aws"), `#!/bin/bash
echo "$*" >> '${log}'
case "$*" in
  *get-caller-identity*) printf '111122223333\\tarn:aws:iam::111122223333:user/pat\\n' ;;
  *describe-stacks*StackStatus*) [[ -n "\${EXISTS:-}" ]] || exit 255; [[ "$EXISTS" == 1 ]] && echo UPDATE_COMPLETE || echo "$EXISTS" ;;
  *describe-stacks*) echo an-output ;;
  *ssm*get-parameter*) echo ami-0123456789abcdef0 ;;
  *create-change-set*) for a in "$@"; do [[ "$a" == file://*template.yaml ]] || [[ "$a" != file://* ]] || cp "\${a#file://}" '${dir}/params'; done ;;
  *put-secret-value*) cat > '${dir}/secret' ;;
  *describe-instance-information*) echo Online ;;
  *send-command*) echo cmd-1 ;;
  *get-command-invocation*Status*) echo Success ;;
  *describe-target-health*) echo healthy ;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "sleep"), "#!/bin/bash\n", { mode: 0o755 });
  const run = (args, { input = "", ...env } = {}) => { try { return { code: 0, out: execFileSync("bash", [path.join(HERE, "deploy.sh"), team, ...args], { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, COMMIT: "a".repeat(40), ...env } }) }; } catch (error) { return { code: error.status, out: error.stdout + error.stderr }; } };
  const calls = () => fs.readFileSync(log, "utf8"), params = () => Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir, "params"), "utf8")).map(p => [p.ParameterKey, p.UsePreviousValue ? true : p.ParameterValue]));
  const no = run([], { input: "n\n" }); assert.equal(no.code, 1); assert.match(no.out, /nothing was changed/); assert.match(calls(), /--change-set-type CREATE/); assert.doesNotMatch(calls(), /execute-change-set/);
  assert.deepEqual(JSON.parse(params().Team), example); assert.equal(params().FoundationModel, "anthropic.claude-opus-5-5"); assert.equal(params().AmiId, "ami-0123456789abcdef0"); assert.equal("Snapshot" in params(), false);
  fs.writeFileSync(log, ""); const again = run([], { input: "n\n", EXISTS: "REVIEW_IN_PROGRESS" }); assert.match(again.out, /nothing was changed/, "answering no the first time doesn't block the next try"); assert.match(calls(), /--change-set-type CREATE/); assert.equal(params().AmiId, "ami-0123456789abcdef0"); assert.equal("Snapshot" in params(), false);
  fs.writeFileSync(log, ""); run([], { input: "n\n", EXISTS: "1" }); assert.match(calls(), /--change-set-type UPDATE/); assert.equal(params().AmiId, true, "an update keeps the image, or the instance would be replaced"); assert.equal(params().DataGb, true); assert.equal(params().SignIn, "cognito");
  fs.writeFileSync(team, JSON.stringify({ ...example, signIn: LOGIN })); const open = run([], { input: "n\n", EXISTS: "1" }); assert.match(open.out, /Cognito is not asked/); assert.equal(params().SignIn, "servant"); fs.writeFileSync(team, JSON.stringify(example)); fs.writeFileSync(log, ""); run([], { input: "n\n", EXISTS: "1" }); assert.equal(params().DeploySubject, "", "a stack from before this parameter has no previous value for it");
  fs.writeFileSync(log, ""); run([], { EXISTS: "1", YES: "1" }); assert.match(calls(), /execute-change-set[\s\S]*create-tags --resources an-output --tags Key=servant-commit,Value=a{40}[\s\S]*send-command/, "a tag GitHub moved is put right before the update reads it");
  fs.writeFileSync(log, ""); const secret = `github_pat_${"x".repeat(40)}`, saved = run(["token"], { input: `${secret}\n`, EXISTS: "1" });
  assert.equal(saved.code, 0, saved.out); assert.equal(fs.readFileSync(path.join(dir, "secret"), "utf8"), secret); assert.ok(!saved.out.includes(secret) && !calls().includes(secret));
  fs.writeFileSync(log, ""); assert.equal(run(["delete"], { input: "no\n", EXISTS: "1" }).code, 1); assert.doesNotMatch(calls(), /delete-stack/);
  fs.writeFileSync(log, ""); run(["invite", "--name", "Pat'; reboot"], { EXISTS: "1" }); assert.match(calls(), /invite --name Pat\\\\\\\\'\\\\\\\\;\\\\\\\\ reboot|Pat\\\\'\\\\;\\\\ reboot/, "a name is a name on the instance too");
});

// Deploys from GitHub Actions (docs/aws.md#deploy-from-github).
const stub = (dir, name, body) => fs.writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
const bash = (args, dir, env = {}) => { try { return { code: 0, out: execFileSync("bash", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env } }) }; } catch (error) { return { code: error.status, out: error.stdout + error.stderr }; } };

test("GitHub may deploy only when the team file names who, and then only one environment of one repository", () => {
  const subject = "repo:example-org@12/servant@34:environment:aws";
  assert.deepEqual(problems({ ...example, deploySubject: subject }), []); assert.deepEqual(problems({ ...example, deploySubject: "repo:example-org/servant:environment:aws" }), []);
  for (const bad of ["repo:example-org/*:environment:aws", "repo:example-org/servant:*", "repo:example-org/servant:ref:refs/heads/main", "", "*"]) assert.match(problems({ ...example, deploySubject: bad }).join(), /deploySubject/, bad);
  assert.match(problems({ ...example, deployProvider: "arn:aws:iam::111122223333:oidc-provider/elsewhere.example" }).join(), /deployProvider/);
  const template = fs.readFileSync(path.join(HERE, "template.yaml"), "utf8"), part = template.slice(template.indexOf("  GitHub:\n"), template.indexOf("\nOutputs:"));
  for (const name of ["DeployDocument", "DeployRole"]) assert.match(part, new RegExp(`  ${name}:\n    Type: [\\w:]+\n    Condition: Deploys\n`));
  assert.match(part, /StringEquals: \{ "token\.actions\.githubusercontent\.com:aud": sts\.amazonaws\.com, "token\.actions\.githubusercontent\.com:sub": !Ref DeploySubject, "token\.actions\.githubusercontent\.com:ref": refs\/heads\/main \}/);
  assert.deepEqual([...part.matchAll(/Action: ([\w:]+)/g)].map(m => m[1]), ["sts:AssumeRoleWithWebIdentity", "ssm:SendCommand", "ec2:CreateTags", "ssm:GetCommandInvocation"]);
});

test("the instance deploys a commit only if it is on main and is the one its tag names, and waits for an answer", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "document-")); t.after(() => fs.rmSync(dir, { recursive: true }));
  const template = fs.readFileSync(path.join(HERE, "template.yaml"), "utf8"), commit = "a".repeat(40);
  const script = template.split("runCommand:\n                - |\n")[1].split("\n  DeployRole:")[0].replace(/^ {18}/gm, "");
  assert.match(script, /^#!\/bin\/bash\nset -euo pipefail\n/); assert.equal(script.match(/\{\{/g).length, 1);
  fs.writeFileSync(path.join(dir, "run"), script.replace("{{ Commit }}", commit).replace("/opt/servant/src", dir).replace("/usr/local/sbin/servant-update", "servant-update"));
  stub(dir, "git", '[[ "$1" != merge-base ]] || [[ -n "${ON_MAIN:-}" ]]'); stub(dir, "sleep", ":"); stub(dir, "servant-update", "echo updated");
  stub(dir, "curl", 'case "$*" in *healthz*) [[ -n "${UP:-}" ]] && echo ready ;; *servant-commit*) echo "$TAG" ;; *) echo token ;; esac');
  const run = env => bash([path.join(dir, "run")], dir, env);
  const good = run({ ON_MAIN: "1", TAG: commit, UP: "1" }); assert.equal(good.code, 0, good.out); assert.match(good.out, /updated\nready/);
  for (const [env, said] of [[{ TAG: commit, UP: "1" }, /not on main/], [{ ON_MAIN: "1", TAG: "b".repeat(40), UP: "1" }, /tag is not/]]) { const no = run(env); assert.equal(no.code, 1); assert.match(no.out, said); assert.doesNotMatch(no.out, /updated/); }
  const down = run({ ON_MAIN: "1", TAG: commit }); assert.equal(down.code, 1); assert.match(down.out, /did not answer/);
});

test("the workflow deploys the newest change to main once its checks pass, and says no more than how it went", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "from-github-")); t.after(() => fs.rmSync(dir, { recursive: true }));
  const log = path.join(dir, "log"), output = path.join(dir, "output"), script = path.join(HERE, "from-github.sh"), commit = "a".repeat(40);
  stub(dir, "gh", `case "$*" in *compare*) echo "$MAIN" ;; *runs*) n=$(cat '${dir}/asked' 2>/dev/null || echo 0); echo $((n+1)) > '${dir}/asked'; if [[ -n "\${SLOW:-}" && $n == 0 ]]; then echo running; else echo "\${CHECK:-}"; fi ;; esac`);
  stub(dir, "aws", `echo "$*" >> '${log}'; case "$*" in *send-command*) echo cmd-1 ;; *Status*) echo "$ENDED" ;; esac`);
  const ready = env => { for (const f of [output, path.join(dir, "asked")]) fs.rmSync(f, { force: true }); const r = bash([script, "ready"], dir, { PAUSE: "0", REPOSITORY: "example-org/servant", COMMIT: commit, GITHUB_OUTPUT: output, ...env }); return { ...r, said: fs.existsSync(output) ? fs.readFileSync(output, "utf8").trim() : "" }; };
  assert.equal(ready({ MAIN: "identical" }).said, "deploy=yes"); assert.equal(ready({ MAIN: "identical", SLOW: "1", CHECK: "success" }).said, "deploy=yes");
  const old = ready({ MAIN: "ahead" }); assert.equal(old.code, 0); assert.equal(old.said, "deploy=no"); assert.equal(ready({ MAIN: "ahead", CHOSEN: "true" }).said, "deploy=yes", "going back to an earlier commit");
  for (const env of [{ MAIN: "diverged", CHOSEN: "true" }, { MAIN: "behind" }, { MAIN: "identical", CHECK: "failure" }, { MAIN: "identical", COMMIT: "main; reboot" }]) { const no = ready(env); assert.equal(no.code, 1); assert.equal(no.said, ""); }
  const deploy = ENDED => { fs.writeFileSync(log, ""); return bash([script, "deploy"], dir, { PAUSE: "0", COMMIT: commit, INSTANCE: "i-1", DOCUMENT: "servant-example-deploy", ENDED }); };
  assert.equal(deploy("Success").code, 0); assert.match(fs.readFileSync(log, "utf8"), /create-tags --resources i-1 --tags Key=servant-commit,Value=a{40}\n.*send-command --instance-ids i-1 --document-name servant-example-deploy .*Commit=a{40}/); assert.doesNotMatch(fs.readFileSync(log, "utf8"), /OutputContent/);
  const failed = deploy("Failed"); assert.equal(failed.code, 1); assert.match(failed.out, /ended with: Failed/); assert.doesNotMatch(failed.out, /i-1/);
  const workflow = fs.readFileSync(path.join(HERE, "../../.github/workflows/aws-deploy.yml"), "utf8");
  assert.match(workflow, /if: vars\.SERVANT_AWS_REGION != ''/); assert.match(workflow, /conclusion == 'success' && github\.event\.workflow_run\.event == 'push'/); assert.match(workflow, /environment: \$\{\{ vars\.SERVANT_AWS_ENVIRONMENT \}\}/);
  assert.match(fs.readFileSync(path.join(HERE, "../../.github/workflows/contracts.yml"), "utf8"), /^name: Servant contracts$/m, "the workflow waits for this name");
});

test("deploy.sh github gives GitHub the three names it needs, in an environment only main may use", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "github-")); t.after(() => fs.rmSync(dir, { recursive: true }));
  const team = path.join(dir, "team.json"), log = path.join(dir, "log"); fs.writeFileSync(log, "");
  stub(dir, "gh", `echo "$*" >> '${log}'; [[ "$*" != *"--input -"* ]] || cat >> '${log}'`);
  stub(dir, "aws", `case "$*" in *get-caller-identity*) printf '111122223333\\tarn:aws:iam::111122223333:user/pat\\n' ;; *StackStatus*) echo UPDATE_COMPLETE ;; *DeployRoleArn*) echo "\${ROLE:-}" ;; *InstanceId*) echo i-1 ;; *DeployDocumentName*) echo servant-example-deploy ;; esac`);
  const run = (extra, env) => { fs.writeFileSync(team, JSON.stringify({ ...example, ...extra })); return bash([path.join(HERE, "deploy.sh"), team, "github"], dir, env); };
  assert.match(run({}, {}).out, /add "deploySubject"/); const deploySubject = "repo:example-org@12/servant@34:environment:aws";
  assert.match(run({ deploySubject }, {}).out, /no role for GitHub yet/); assert.equal(fs.readFileSync(log, "utf8"), "");
  const done = run({ deploySubject }, { ROLE: "arn:aws:iam::111122223333:role/x" }); assert.equal(done.code, 0, done.out); const calls = fs.readFileSync(log, "utf8");
  assert.match(calls, /-X PUT repos\/example-org\/servant\/environments\/aws --input -\n\{"deployment_branch_policy":\{"protected_branches":false,"custom_branch_policies":true\}\}/); assert.match(calls, /deployment-branch-policies -f name=main -f type=branch/);
  assert.match(calls, /secret set SERVANT_AWS_ROLE --repo example-org\/servant --env aws --body arn:aws:iam::111122223333:role\/x/); assert.match(calls, /variable set SERVANT_AWS_REGION --repo example-org\/servant --body us-east-1\n$/, "last, because it turns deploys on");
  assert.doesNotMatch(done.out, /role\/x|i-1/);
});
