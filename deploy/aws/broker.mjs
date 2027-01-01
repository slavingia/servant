#!/usr/bin/env node
// The one service that uses the instance's role and the GitHub token, for everyone's agents, without showing them either.
// It is a user of its own; agents ask it on localhost and can't read this process (docs/aws.md).
//   /model/v1/messages        the one model the team uses, on Amazon Bedrock, in the shape Anthropic's API has
//   /github/<owner>/<name>    git over HTTPS, for the team's own repositories only; a push may only touch live/ branches
//   /pulls/<owner>/<name>     open a pull request there, or find the one that is open for a branch
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { fileURLToPath } from "node:url";
import { projectsOf } from "./settings.mjs";
import { call, roleCredentials, sign } from "./sign.mjs";

const HOP = new Set(["host", "connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "authorization", "x-api-key", "cookie", "expect"]);
const PUSHABLE = /^refs\/heads\/live\/[a-z0-9]{6,40}$/, BODY_MAX = 40 * 1024 * 1024;

/** The branches a push wants to change, from the start of its body; null when more is needed, false when it makes no sense. */
export function pushedRefs(buffer) {
  const refs = [];
  for (let at = 0; ;) {
    if (buffer.length < at + 4) return null;
    const text = buffer.toString("latin1", at, at + 4);
    if (!/^[0-9a-f]{4}$/i.test(text)) return false;
    const length = parseInt(text, 16);
    if (length === 0) return refs.length ? refs : false;
    if (length < 5) return false;
    if (buffer.length < at + length) return null;
    const line = /^[0-9a-f]{40,64} [0-9a-f]{40,64} ([^\0\n]+)/.exec(buffer.toString("utf8", at + 4, at + length));
    if (!line) return false; // shallow and signed pushes: not something Servant does
    refs.push(line[1]); at += length;
  }
}

/** An Anthropic request as Bedrock's InvokeModel takes it: the model is in the address, and caching is marked on a block. */
export function toBedrock(body) {
  const { model, stream, cache_control: cache, ...rest } = body;
  const out = { anthropic_version: "bedrock-2023-05-31", ...rest };
  const last = out.messages?.at(-1);
  if (cache && last) {
    const blocks = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content, end = blocks.at(-1);
    if (end && !["thinking", "redacted_thinking"].includes(end.type)) out.messages = [...out.messages.slice(0, -1), { ...last, content: [...blocks.slice(0, -1), { ...end, cache_control: cache }] }];
  }
  return out;
}

/** Bedrock's binary event stream, piece by piece: feed(chunk) returns the events that are whole, as { type, data }. */
export function eventStream() {
  let held = Buffer.alloc(0);
  return chunk => {
    held = held.length ? Buffer.concat([held, chunk]) : chunk;
    const events = [];
    while (held.length >= 12) {
      const total = held.readUInt32BE(0), headersLength = held.readUInt32BE(4);
      if (total < 16 || total > 32 * 1024 * 1024 || headersLength > total - 16) throw new Error("the model's answer made no sense");
      if (held.length < total) break;
      const headers = {};
      for (let at = 12; at < 12 + headersLength;) {
        const name = held.toString("utf8", at + 1, at + 1 + held[at]); at += 1 + held[at];
        if (held[at] !== 7) throw new Error("the model's answer made no sense"); // every header here is a string
        const length = held.readUInt16BE(at + 1); headers[name] = held.toString("utf8", at + 3, at + 3 + length); at += 3 + length;
      }
      const payload = JSON.parse(held.toString("utf8", 12 + headersLength, total - 4) || "{}");
      held = held.subarray(total);
      if (headers[":message-type"] === "event") { if (payload.bytes) events.push(JSON.parse(Buffer.from(payload.bytes, "base64").toString("utf8"))); }
      else events.push({ type: "error", error: { type: /throttl/i.test(headers[":exception-type"]) ? "rate_limit_error" : /validation/i.test(headers[":exception-type"]) ? "invalid_request_error" : "api_error", message: payload.message || headers[":exception-type"] || headers[":error-message"] || "the model stopped" } });
    }
    return events;
  };
}

export function createBroker({ model, region, suffix = "amazonaws.com", credentials, bedrock = `https://bedrock-runtime.${region}.${suffix}`, githubToken = async () => "", repos = [], github = "https://github.com", api = "https://api.github.com", log = console }) {
  const allowed = new Map(repos.map(repo => [repo.toLowerCase(), repo]));
  const refuse = (res, status, message) => { res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" }); res.end(`${message}\n`); };
  const wrong = (res, status, message) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "api_error", message } })); };
  const open = (url, options, onAnswer) => (url.protocol === "http:" ? http : https).request(url, options, onAnswer);

  async function askModel(req, res) {
    const parts = []; let size = 0;
    for await (const part of req) { size += part.length; if (size > BODY_MAX) return wrong(res, 413, "That is too much for one request"); parts.push(part); }
    let asked; try { asked = JSON.parse(Buffer.concat(parts)); } catch { return wrong(res, 400, "That isn't JSON"); }
    // The role allows this one model and no other; said here too, so the reason is plain.
    if (asked.model !== model) return wrong(res, 403, `This server uses ${model} and no other model`);
    const body = JSON.stringify(toBedrock(asked)), url = new URL(`${bedrock}/model/${encodeURIComponent(model)}/${asked.stream ? "invoke-with-response-stream" : "invoke"}`);
    const headers = { "content-type": "application/json", accept: asked.stream ? "application/vnd.amazon.eventstream" : "application/json" };
    const signed = sign({ method: "POST", url, headers, body, service: "bedrock", region, credentials: await credentials() });
    const upstream = open(url, { method: "POST", headers: { ...signed, "content-length": Buffer.byteLength(body) } }, incoming => {
      if (incoming.statusCode !== 200 || !asked.stream) {
        let text = ""; incoming.setEncoding("utf8"); incoming.on("data", c => { text += c; }).on("end", () => {
          if (incoming.statusCode === 200) { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(text); }
          let said = ""; try { said = JSON.parse(text).message || ""; } catch { /* not JSON */ }
          log.error(`[broker] Bedrock said no: ${incoming.statusCode} ${incoming.headers["x-amzn-errortype"] || ""}`);
          wrong(res, incoming.statusCode, said || `Bedrock answered ${incoming.statusCode}`);
        });
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" }); res.flushHeaders();
      const feed = eventStream();
      incoming.on("data", chunk => { try { for (const event of feed(chunk)) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`); } catch (error) { log.error(`[broker] ${error.message}`); res.destroy(); upstream.destroy(); } });
      incoming.on("end", () => res.end()).on("error", () => res.destroy());
    });
    upstream.setTimeout(600_000, () => upstream.destroy(new Error("no answer in ten minutes")));
    upstream.on("error", error => { if (res.headersSent || res.destroyed) return res.destroy(); log.error(`[broker] Bedrock could not be reached: ${error.code || error.message}`); wrong(res, 502, "The model could not be reached"); });
    res.on("close", () => upstream.destroy());
    upstream.end(body);
  }

  function pass(req, res, url, headers, { first, ended = false } = {}) {
    const clean = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !HOP.has(name)));
    const upstream = open(url, { method: req.method, headers: { ...clean, ...headers } }, incoming => {
      res.writeHead(incoming.statusCode, Object.fromEntries(Object.entries(incoming.headers).filter(([name]) => !["connection", "keep-alive", "transfer-encoding", "set-cookie"].includes(name))));
      res.flushHeaders();
      incoming.on("error", () => res.destroy()).pipe(res);
    });
    upstream.on("error", error => {
      if (res.headersSent || res.destroyed) return res.destroy();
      log.error(`[broker] ${url.host} could not be reached: ${error.code || error.message}`);
      refuse(res, 502, `${url.host} could not be reached from this server`);
    });
    res.on("close", () => upstream.destroy());
    if (first?.length) upstream.write(first);
    if (ended) upstream.end(); else req.pipe(upstream);
  }

  async function askGithub(req, res, url) {
    const git = /^\/github\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(url.pathname);
    const pulls = /^\/pulls\/([\w.-]+\/[\w.-]+)$/.exec(url.pathname), repo = allowed.get((git || pulls)?.[1].toLowerCase());
    if (!repo) return refuse(res, 404, "This server only reaches its own team's repositories this way");
    // Paused while the token is fetched, so none of a push is missed.
    req.pause();
    const token = await githubToken();
    if (pulls) {
      if (!["GET", "POST"].includes(req.method)) return refuse(res, 405, "Not allowed");
      return pass(req, res, new URL(`${api}/repos/${repo}/pulls${req.method === "GET" ? url.search : ""}`), { ...(token ? { authorization: `Bearer ${token}` } : {}), accept: "application/vnd.github+json", "user-agent": "servant" });
    }
    const target = new URL(`${github}/${repo}.git/${git[2]}${url.search}`);
    const headers = token ? { authorization: `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}` } : {};
    if (git[2] !== "git-receive-pack") return pass(req, res, target, headers);
    if (req.headers["content-encoding"]) return refuse(res, 415, "Send the push uncompressed");
    let first = Buffer.alloc(0), decided = false;
    const decide = ended => {
      if (decided) return;
      // git may ask with an empty list first, to see whether it may push at all.
      const empty = first.toString("latin1") === "0000", refs = empty && ended ? [] : pushedRefs(first);
      if ((refs === null && !ended && first.length < 65_536) || (empty && !ended)) return;
      decided = true; req.pause();
      if (!refs || refs.some(ref => !PUSHABLE.test(ref))) { req.resume(); return refuse(res, 403, "From this server, only a live prototype's own branch (live/...) can be pushed"); }
      pass(req, res, target, headers, { first, ended });
    };
    req.on("data", chunk => { if (!decided) { first = Buffer.concat([first, chunk]); decide(false); } });
    req.on("end", () => decide(true));
    req.on("error", () => res.destroy());
    req.resume();
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://broker");
    const failed = error => { log.error(`[broker] ${error.message}`); if (!res.headersSent) wrong(res, 503, error.message); else res.destroy(); };
    if (url.pathname === "/model/v1/messages" && req.method === "POST") return void askModel(req, res).catch(failed);
    void askGithub(req, res, url).catch(failed);
  });
  server.requestTimeout = 0;
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const settings = JSON.parse(fs.readFileSync("/etc/servant/settings.json", "utf8")), { region, suffix, team, test = {} } = settings;
  const credentials = roleCredentials(test.metadata ? { base: test.metadata } : {});
  // Read from Secrets Manager when it is needed and kept ten minutes, so a new token works without a restart.
  let held = { at: 0, token: "" };
  const githubToken = async () => {
    if (test.githubToken) return test.githubToken;
    if (!settings.githubSecret || Date.now() - held.at < 600_000) return held.token;
    try { held = { at: Date.now(), token: (await call({ service: "secretsmanager", target: "secretsmanager.GetSecretValue", input: { SecretId: settings.githubSecret }, region, suffix, credentials })).SecretString.trim() }; }
    catch (error) { console.error(`[broker] the GitHub token could not be read: ${error.code || error.message}`); held = { at: Date.now() - 570_000, token: held.token }; }
    return held.token;
  };
  createBroker({ model: team.model, region, suffix, credentials, githubToken, repos: projectsOf(team).map(p => p.repo), ...(test.bedrock ? { bedrock: test.bedrock } : {}), ...(test.github ? { github: test.github, api: test.githubApi } : {}) })
    .listen(7001, "127.0.0.1", () => console.log("[broker] ready"));
}
