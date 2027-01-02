#!/usr/bin/env node
// Tells the team in Servant when the agent is back after the Google sign-in it runs on expired.
//
// For a server whose agent uses a person's Google sign-in (`gcloud auth application-default login`,
// docs/agent.md) in an organization that makes people sign in again every few hours. Run it every
// minute or two (launchd, systemd or cron). Each run asks Google for a token with the same file the
// agent uses, the same way the agent does:
//   - Google refuses the sign-in             -> remember when the agent went away
//   - Google accepts it again after that     -> post once in Servant, then forget
//   - anything else (no network, a 5xx, an unreadable file) -> change nothing
// A post that fails is tried again on the next run. Nothing here signs in: a person still does that.
// It posts as the linked device (docs/mcp.md), so the message shows as that person.
//
//   node mcp/src/signin-watch.ts            one check
//   node mcp/src/signin-watch.ts status     the state and what a check sees now; posts nothing
//   node mcp/src/signin-watch.ts test       post a sample to `testChat`
//
// Settings: ~/.config/servant-mcp/signin-watch.json (see docs/mcp.md).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accountFile, call, loadAccount } from "./client.ts";

export type Settings = {
  chat: string;                // the shared chat the message goes to
  alert?: string[];            // user ids of the people in it to alert; default: nobody, it is just there to read
  reason?: string;             // ends "because …"; default: the Google sign-in it runs on expired
  timeZone?: string;           // for the times in the message; default: this computer's
  testChat?: string;           // where `test` posts
};
export type State = { downSince?: number; upAt?: number; lastAway?: { from: number; to: number } };
export type Seen = "ok" | "expired" | "unknown";

const TOKEN_URI = "https://oauth2.googleapis.com/token";

/** What Google says about the sign-in in a credentials file, with a reason that never holds a secret. */
export async function check(file: string, fetcher: typeof fetch = fetch): Promise<[Seen, string]> {
  let creds: any;
  try { creds = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e: any) { return ["unknown", `cannot read the credentials file (${e.code || e.name})`]; }
  if (creds?.type !== "authorized_user") return ["unknown", `credentials of type ${creds?.type} are not a person's sign-in`];
  const form = new URLSearchParams({ grant_type: "refresh_token", client_id: creds.client_id, client_secret: creds.client_secret, refresh_token: creds.refresh_token });
  let res: Response, body: any;
  try {
    res = await fetcher(TOKEN_URI, { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
    body = await res.json().catch(() => ({}));
  } catch (e: any) { return ["unknown", `Google could not be reached (${e.name})`]; }
  if (res.ok && body.access_token) return ["ok", "Google accepted the sign-in"];
  if (res.status === 400 && body.error === "invalid_grant") return ["expired", `Google refused the sign-in (${body.error_subtype || body.error})`];
  return ["unknown", `Google answered ${res.status} ${body.error || ""}`.trim()];
}

/** "7 minutes", "1 hour", "12.4 hours". */
export function length(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 6) / 10;
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

/** The message people read: that it is back, how long it was away, why, and what to do. */
export function message(downSince: number, upAt: number, { reason, timeZone }: Partial<Settings> = {}): string {
  const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone, weekday: "long" });
  const from = day(downSince) === day(upAt) ? clock(downSince) : `${day(downSince)} ${clock(downSince)}`;
  return `The agent is back. It was away for about ${length(upAt - downSince)} (${from} to ${clock(upAt)}) `
    + `because ${reason || "the Google sign-in it runs on expired"}. If you asked it something in that time and got an error, ask again.`;
}

/** One run: what to keep, what to post, and what to write in the log. Posting is the caller's, through `post`. */
export async function step(state: State, seen: Seen, why: string, settings: Settings, post: (chat: string, text: string) => Promise<void>, now = Date.now()): Promise<{ state: State; note?: string }> {
  if (seen === "expired" && !state.downSince) return { state: { ...state, downSince: now }, note: `agent away: ${why}` };
  if (seen === "ok" && state.downSince) {
    const upAt = state.upAt || now;
    try { await post(settings.chat, message(state.downSince, upAt, settings)); } catch (e: any) {
      return { state: { ...state, upAt }, note: `agent back, but the post failed and will be tried again: ${String(e?.message || e).slice(0, 200)}` };
    }
    return { state: { lastAway: { from: state.downSince, to: upAt } }, note: `agent back after ${length(upAt - state.downSince)}: told ${settings.chat}` };
  }
  return { state, ...(seen === "unknown" ? { note: `no change: ${why}` } : {}) };
}

async function main() {
  const dir = path.dirname(accountFile());
  const settingsFile = path.join(dir, "signin-watch.json"), stateFile = path.join(dir, "signin-watch-state.json");
  const credentials = process.env.GOOGLE_APPLICATION_CREDENTIALS || path.join(os.homedir(), ".config", "gcloud", "application_default_credentials.json");
  let settings: Settings;
  try { settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch { throw new Error(`no settings: write {"chat": "<id>"} to ${settingsFile} (docs/mcp.md)`); }
  if (!settings.chat) throw new Error(`${settingsFile} needs "chat": the id of a shared chat${"conversation" in settings ? ", in place of \"conversation\": channels were removed" : ""} (docs/mcp.md)`);
  const log = (text: string) => console.log(`${new Date().toISOString()}  ${text}`);
  const post = async (chat: string, text: string, alert = settings.alert) => {
    const account = loadAccount();
    if (!account) throw new Error("not signed in to Servant: run `node mcp/src/index.ts link` (docs/mcp.md)");
    await call(account, "POST", `/v1/chats/${encodeURIComponent(chat)}/messages`, { text, agent: false, ...(alert?.length ? { mentions: alert } : {}) });
  };
  let state: State = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { /* first run */ }

  const mode = process.argv[2] || "run";
  if (mode === "test") {
    if (!settings.testChat) throw new Error(`${settingsFile} needs "testChat"`);
    await post(settings.testChat, message(Date.now() - 95 * 60000, Date.now(), settings), []);
    return log(`sample posted to ${settings.testChat}`);
  }
  const [seen, why] = await check(credentials);
  if (mode === "status") return console.log(JSON.stringify({ now: seen, why, state, postsTo: settings.chat }, null, 2));
  if (mode !== "run") throw new Error("commands: (none) | status | test");
  const next = await step(state, seen, why, settings, post);
  if (next.state !== state) {
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(next.state, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(`${stateFile}.tmp`, stateFile);
  }
  if (next.note) log(next.note);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main().catch(e => { console.error(`${new Date().toISOString()}  failed: ${e.message}`); process.exit(1); });
}
