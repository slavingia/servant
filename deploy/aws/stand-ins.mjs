// For the tests: the services the server talks to, as far as it uses them. Bedrock, the instance metadata service, GitHub
// (git's own server in front of a repository on this computer) and the load balancer that signs for who someone is.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

/** One message of Bedrock's event stream. The checksums are left empty: the broker relies on TLS for those. */
export function frame(data, exception = "") {
  const header = (name, value) => Buffer.concat([Buffer.from([name.length]), Buffer.from(name), Buffer.from([7, 0, value.length]), Buffer.from(value)]);
  const headers = Buffer.concat(exception ? [header(":exception-type", exception), header(":message-type", "exception")] : [header(":event-type", "chunk"), header(":message-type", "event")]);
  const payload = Buffer.from(JSON.stringify(exception ? data : { bytes: Buffer.from(JSON.stringify(data)).toString("base64") })), out = Buffer.alloc(16 + headers.length + payload.length);
  out.writeUInt32BE(out.length, 0); out.writeUInt32BE(headers.length, 4); headers.copy(out, 12); payload.copy(out, 12 + headers.length);
  return out;
}

/** The model does what the last message asks: "RUN: <command>" becomes a shell command, and its output the reply. */
export async function fakeBedrock() {
  const asked = [];
  const server = http.createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    const request = JSON.parse(body); asked.push({ url: req.url, authorization: req.headers.authorization, body: request });
    const last = request.messages.at(-1), parts = Array.isArray(last.content) ? last.content : [{ type: "text", text: last.content }];
    const result = parts.find(p => p.type === "tool_result"), command = /RUN: (.+)/.exec(parts.filter(p => p.type === "text").map(p => p.text).join("\n"))?.[1];
    const text = result ? `Output: ${typeof result.content === "string" ? result.content : result.content.map(c => c.text || "").join("")}` : "Hello from the agent.";
    const send = (type, data) => res.write(frame({ type, ...data }));
    res.writeHead(200, { "Content-Type": "application/vnd.amazon.eventstream" });
    send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 1 } } });
    if (command && !result) { send("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_${asked.length}`, name: "bash", input: {} } }); send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify({ cmd: command }) } }); }
    else { send("content_block_start", { index: 0, content_block: { type: "text", text: "" } }); send("content_block_delta", { index: 0, delta: { type: "text_delta", text } }); }
    send("content_block_stop", { index: 0 }); send("message_delta", { delta: { stop_reason: command && !result ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }); send("message_stop", {}); res.end();
  });
  return { server, asked, port: await listen(server) };
}

export async function fakeMetadata(secret) {
  const server = http.createServer((req, res) => {
    if (req.url === "/latest/api/token" && req.method === "PUT") return res.end("metadata-token");
    if (req.headers["x-aws-ec2-metadata-token"] !== "metadata-token") { res.writeHead(401); return res.end(); }
    res.end(req.url.endsWith("/security-credentials/") ? "servant-role" : JSON.stringify({ AccessKeyId: "ASIAEXAMPLE", SecretAccessKey: secret, Token: "session-token", Expiration: new Date(Date.now() + 3_600_000).toISOString() }));
  });
  return { server, port: await listen(server) };
}

export async function fakeGithub(dir, { token, files }) {
  const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const hub = path.join(dir, "hub/example-org/example-app.git"), seed = path.join(dir, "seed"), pulls = [];
  fs.mkdirSync(path.dirname(hub), { recursive: true }); sh(dir, "git", "init", "--quiet", "--bare", "--initial-branch=main", hub); sh(hub, "git", "config", "http.receivepack", "true");
  sh(dir, "git", "clone", "--quiet", hub, seed); for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(seed, name), text);
  sh(seed, "git", "add", "-A"); sh(seed, "git", "-c", "user.name=Pat Tester", "-c", "user.email=pat@example.gov", "commit", "--quiet", "-m", "Start"); sh(seed, "git", "push", "--quiet", "origin", "HEAD:main");
  sh(dir, "git", "clone", "--quiet", "--bare", hub, path.join(dir, "hub/example-org/other-app.git")); // a second project
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://hub");
    if (url.pathname === "/api/repos/example-org/example-app/pulls") { let body = ""; req.on("data", c => { body += c; }).on("end", () => { pulls.push({ ...JSON.parse(body), auth: req.headers.authorization }); res.writeHead(201, { "Content-Type": "application/json" }); res.end('{"html_url":"https://github.com/example-org/example-app/pull/7"}'); }); return; }
    if (Buffer.from((req.headers.authorization || "").replace(/^Basic /, ""), "base64").toString() !== `x-access-token:${token}`) { res.writeHead(401); return res.end(); }
    const h = req.headers, git = spawn("git", ["http-backend"], { env: { PATH: process.env.PATH, GIT_PROJECT_ROOT: path.join(dir, "hub"), GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: req.method, CONTENT_TYPE: h["content-type"] || "", ...(h["content-encoding"] ? { HTTP_CONTENT_ENCODING: h["content-encoding"] } : {}), ...(h["content-length"] ? { CONTENT_LENGTH: h["content-length"] } : {}), GIT_PROTOCOL: h["git-protocol"] || "", REMOTE_USER: "servant", REMOTE_ADDR: "127.0.0.1" } });
    req.pipe(git.stdin); git.stdin.on("error", () => {});
    let head = Buffer.alloc(0), started = false;
    git.stdout.on("data", chunk => {
      if (started) return res.write(chunk);
      head = Buffer.concat([head, chunk]); const end = head.indexOf("\r\n\r\n"); if (end < 0) return;
      const headers = Object.fromEntries(head.toString("utf8", 0, end).split("\r\n").map(l => l.split(": "))), status = parseInt(headers.Status || "200", 10); delete headers.Status;
      started = true; res.writeHead(status, headers); res.write(head.subarray(end + 4));
    });
    git.on("close", () => res.end());
  });
  return { server, hub, pulls, port: await listen(server) };
}

/** In front of the gate: says, signed, that `door.person` is the one asking, or says nothing when it is "". */
export async function fakeLoadBalancer({ name, target }) {
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }), kid = "11111111-2222-3333-4444-555555555555", part = o => Buffer.from(JSON.stringify(o)).toString("base64");
  const keys = http.createServer((req, res) => { res.writeHead(req.url === `/${kid}` ? 200 : 404); res.end(pair.publicKey.export({ type: "spki", format: "pem" })); });
  const door = { person: "", keys, keysPort: await listen(keys) };
  door.server = http.createServer((req, res) => {
    const text = `${part({ alg: "ES256", kid, signer: name, exp: Math.floor(Date.now() / 1000) + 120 })}.${part({ email: door.person, email_verified: "true" })}`;
    const headers = { ...req.headers, "x-forwarded-for": "198.51.100.7", ...(door.person ? { "x-amzn-oidc-data": `${text}.${crypto.sign("sha256", Buffer.from(text), { key: pair.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64")}` } : {}) };
    const up = https.request({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers, rejectUnauthorized: false }, r => { res.writeHead(r.statusCode, r.headers); res.flushHeaders(); r.pipe(res); });
    up.on("error", () => res.destroy()); res.on("close", () => up.destroy()); req.pipe(up);
  });
  door.port = await listen(door.server);
  return door;
}
