#!/usr/bin/env node
// Servant MCP server: lets any MCP-capable tool (Claude, Codex, Cursor, your own vibe-coded client)
// ask your team's agent and write in the chats you share, as you, over the app's encryption.
//
//   node src/index.ts link "<invite or workspace link>"   sign in once (approve on your phone)
//   node src/index.ts                                     run the MCP server on stdio
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { call, link, loadAccount, parseWorkspace, streamAgent, accountFile, type Account } from "./client.ts";

const [cmd, arg, name] = process.argv.slice(2);
if (cmd === "link") {
  if (!arg) { console.error('Usage: servant-mcp link "<invite or workspace link>" [device name]'); process.exit(2); }
  try { await link(parseWorkspace(arg), name || "MCP client"); process.exit(0); }
  catch (e: any) { console.error(e?.code === "expired_device_link" ? "The sign-in code expired before it was approved. Run link again" : e?.message || String(e)); process.exit(1); }
}

function account(): Account {
  const a = loadAccount();
  if (!a) throw new Error(`Not signed in. Run: servant-mcp link "<invite or workspace link>" (saves ${accountFile()})`);
  return a;
}
const api = <T = any>(method: string, path: string, body?: unknown) => call<T>(account(), method, path, body);
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] });
const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>) =>
  server.tool(name, description, shape, async (args: any) => {
    try { return ok(await run(args)); }
    catch (e: any) { return { isError: true, content: [{ type: "text" as const, text: e?.message || String(e) }] }; }
  });

const server = new McpServer({ name: "servant", version: "2027.1.0" });

// Who you are and who's here.
// Ids come from an LLM, so keep them to the characters real ids use ("..", slashes and the like would reshape the URL).
const id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/, "not a valid id");
tool("whoami", "The signed-in person and server.", {}, async () => { const a = account(); return { user: a.user, server: a.serverName, address: a.server }; });
tool("list_people", "Everyone on the server: id, name, role.", {}, async () => (await api("GET", "/v1/people")).people);
tool("set_unlimited_tokens", "Owner only: lift (true) or restore (false) someone's daily agent token limit. Pass their user id from list_people.",
  { user_id: id, unlimited: z.boolean() },
  async ({ user_id, unlimited }) => (await api("PATCH", `/v1/people/${encodeURIComponent(user_id)}`, { unlimitedTokens: unlimited })).person);

// Chats with the agent, and with the people you share them with.
tool("list_agent_chats", "Your chats with the agent, newest first.", {}, async () =>
  (await api("GET", "/v1/chats")).chats.map((c: any) => ({ id: c.id, title: c.title, shared: c.shared, archived: c.archived || undefined, updatedAt: c.updatedAt })));
tool("new_agent_chat", "Start an agent chat. shared=true lets everyone on the server follow it.", { title: z.string().optional(), shared: z.boolean().optional() },
  async ({ title, shared }) => {
    const chat = (await api("POST", "/v1/chats", title ? { title } : {})).chat;
    if (shared) await api("PATCH", `/v1/chats/${chat.id}`, { shared: true });
    return { id: chat.id, title: chat.title, shared: !!shared };
  });
tool("ask_agent", "Send a message in an agent chat and wait for the reply (can take minutes for real work). If the agent is busy with another message in this chat, this waits its turn.",
  { chat_id: id, text: z.string().min(1).max(100000) },
  async ({ chat_id, text }) => streamAgent(account(), chat_id, text));
tool("send_message", "Write to the people in a shared chat: the agent reads it with the next question and doesn't answer it. To alert people, pass their user ids from list_people.",
  { chat_id: id, text: z.string().min(1).max(40000), alert: z.array(id).max(50).optional() },
  async ({ chat_id, text, alert }) => ({ id: (await api("POST", `/v1/chats/${encodeURIComponent(chat_id)}/messages`, { text, agent: false, ...(alert?.length ? { mentions: alert } : {}) })).message.id, chat_id }));
tool("read_agent_chat", "The messages in an agent chat, and who wrote each.", { chat_id: id }, async ({ chat_id }) =>
{
  const { chat, messages } = await api("GET", `/v1/chats/${encodeURIComponent(chat_id)}/messages`);
  // A message says who wrote it only when that isn't the person who started the chat.
  return messages.map((m: any) => ({ id: m.id, from: m.role === "user" ? m.postedBy?.name ?? chat?.author?.name ?? account().user.name : "Agent", at: m.at, text: m.text }));
});

await server.connect(new StdioServerTransport());
