// End to end: a throwaway Servant server; the MCP signs in through the device-link flow (a "phone"
// approves it), then a real MCP client calls the tools over stdio.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

test("link with phone approval, then list, read, post and ask the agent through MCP", { timeout: 120000 }, async () => {
  const data = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "servant-mcp-"));
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "servant-mcp-home-"));
  // A stand-in agent: every reply is "Done: <message>", less what Servant told it first.
  const { FAKE_MOTE, fakeMote } = await import(path.join(root, "server/fake-mote-control.mjs"));
  const agent = fakeMote(data, { script: `export default ({ text }) => "Done: " + (text.startsWith("(From Servant") ? text.slice(text.lastIndexOf(")\\n\\n") + 3) : text);\n` });
  for (const k of Object.keys(process.env)) if (/^(SERVANT_|HERMES_|API_SERVER_KEY)/.test(k)) delete process.env[k];
  const dropDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "servant-mcp-drop-"));
  const config = { fileDrop: { dir: dropDir }, host: "127.0.0.1", port: 0, name: "MCP test", agentName: "Agent", agentAccess: "full", publicUrl: "", discoveryUrl: "", adminKey: "",
    agent: { command: FAKE_MOTE, home: path.join(data, "agent", "home"), cwd: data } };
  fs.writeFileSync(path.join(data, "config.json"), JSON.stringify(config));
  fs.writeFileSync(path.join(data, "push.json"), "{}");
  Object.assign(process.env, agent.env, { SERVANT_DATA_DIR: data, SERVANT_PUSH_CONFIG: path.join(data, "push.json") });
  const mod = await import(path.join(root, "server/server.mjs"));
  const srv = await mod.startServer(config);
  const port = srv.address().port, base = `http://127.0.0.1:${port}`;
  const { serverIdentity } = await import(path.join(root, "server/secure-transport.mjs"));
  const key = serverIdentity(data).publicKey;
  const { testFetch } = await import(path.join(root, "server/encrypted-test-client.mjs"));
  const { TERMS_VERSION, TERMS_ITEMS } = await import(path.join(root, "server/terms.mjs"));
  const code = new URL(mod.pairLink(mod.createInvite({ name: "Ana Ruiz", role: "owner" })).replace("servant://", "http://x/")).searchParams.get("code");
  const phone = await (await testFetch(data, base + "/v1/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, device: "iPhone", terms: { version: TERMS_VERSION, items: TERMS_ITEMS } }) })).json();
  const phoneCall = async (method: string, p: string, body?: unknown) => (await testFetch(data, base + p, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${phone.token}` }, body: body ? JSON.stringify(body) : undefined })).json();

  // 1. Link: the CLI prints a servant://link-device link; the phone approves it.
  const { spawn } = await import("node:child_process");
  const env = { ...process.env, SERVANT_MCP_HOME: home };
  const linker = spawn(process.execPath, [path.join(here, "index.ts"), "link", JSON.stringify({ server: base, serverKey: key }), "Test laptop"], { env });
  let out = ""; linker.stderr.on("data", d => { out += d; });
  for (let i = 0; i < 100 && !/link-device\?id=/.test(out); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(out, /link-device\?id=/, `the link command printed a link: ${out}`);
  const linkId = new URL(out.match(/servant:\/\/link-device\?\S+/)![0].replace("servant://", "http://x/")).searchParams.get("id")!;
  assert.equal((await phoneCall("GET", `/v1/device-links/${linkId}`)).device, "Test laptop", "the phone sees what it's approving");
  await phoneCall("POST", `/v1/device-links/${linkId}/approve`, {});
  const exit = await new Promise(r => linker.on("exit", r));
  assert.equal(exit, 0, out);
  const saved = JSON.parse(fs.readFileSync(path.join(home, "account.json"), "utf8"));
  assert.equal(saved.user.name, "Ana Ruiz");
  assert.equal((fs.statSync(path.join(home, "account.json")).mode & 0o777), 0o600, "token file is private");

  // 2. MCP over stdio.
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "index.ts")], env: env as Record<string, string> }));
  try {
    const tools = (await client.listTools()).tools.map(t => t.name);
    for (const t of ["whoami", "list_conversations", "read_messages", "send_message", "ask_agent", "new_agent_chat", "request_code", "drop_file"]) assert.ok(tools.includes(t), t);
    const text = async (name: string, args: Record<string, unknown> = {}) => {
      const r: any = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`);
      return JSON.parse(r.content[0].text);
    };
    assert.equal((await text("whoami")).user.name, "Ana Ruiz");
    const general = (await text("list_conversations")).find((c: any) => c.name === "general");
    assert.ok(general, "general is listed");
    const sent = await text("send_message", { conversation_id: general.id, text: "Hello from an MCP client" });
    assert.ok(sent.id);
    const msgs = await text("read_messages", { conversation_id: general.id });
    assert.equal(msgs.at(-1).text, "Hello from an MCP client");
    assert.equal(msgs.at(-1).from, "Ana Ruiz");
    const chat = await text("new_agent_chat", { title: "From MCP", shared: true });
    const answer = await text("ask_agent", { chat_id: chat.id, text: "summarize the week" });
    assert.match(answer.text, /Done: summarize the week/);
    // Documents: an agent writes the project's architecture page, reads it back and finds it in the project.
    const project = (await phoneCall("POST", "/v1/projects", { name: "Docs" })).project;
    const written = await text("write_document", { title: "Architecture", text: "# One server", project: project.id });
    assert.deepEqual([written.project, written.can_edit], [project.id, true]);
    assert.equal((await text("read_document", { document_id: written.id })).text, "# One server");
    const updated = await text("write_document", { document_id: written.id, text: "# One server, no dependencies", version: written.version });
    assert.equal(updated.version, written.version + 1);
    assert.deepEqual((await text("list_documents", { project: project.id })).map((d: any) => d.title), ["Architecture"]);
    assert.deepEqual((await text("list_documents", { project: "workspace" })).filter((d: any) => d.title === "Architecture"), []);
    // The batch copy into Jira: one command writes the import file, another records the keys Jira gave.
    // The server under test runs in this process, so the command must not block it.
    const run = (args: string[]) => new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(here, "index.ts"), ...args], { env });
      let stdout = "", stderr = "";
      child.stdout.on("data", d => { stdout += d; }); child.stderr.on("data", d => { stderr += d; });
      child.on("exit", status => status === 0 ? resolve(stdout) : reject(new Error(`${args[0]} exited ${status}: ${stderr}`)));
    });
    const epic = (await phoneCall("POST", "/v1/todos", { text: "Guest mode", type: "epic" })).todo;
    const bug = (await phoneCall("POST", "/v1/todos", { text: "Sign-in fails, sometimes", type: "bug", priority: "high", estimate: 3, parentId: epic.id })).todo;
    await phoneCall("POST", `/v1/todos/${bug.id}/comments`, { text: "Seen on a phone only" });
    const csvFile = path.join(home, "out.csv");
    const exportLog = await run(["jira-export", csvFile]);
    assert.equal(exportLog, "", "nothing on stdout; the file is the output");
    const csv = fs.readFileSync(csvFile, "utf8");
    assert.match(csv, /^Issue Key,Issue Id,Parent Id,Summary,Issue Type,Status,Priority,/);
    assert.match(csv, new RegExp(`\\r\\n,${epic.number},,Guest mode,Epic,To Do,`));
    assert.match(csv, new RegExp(`\\r\\n,${bug.number},${epic.number},"Sign-in fails, sometimes",Bug,To Do,High,,,Ana Ruiz,.*,3,,servant-${bug.number},.*; Ana Ruiz; Seen on a phone only\\r\\n`));
    // What Jira hands back after the import: its own keys beside the labels the file carried.
    const jiraFile = path.join(home, "jira.csv");
    fs.writeFileSync(jiraFile, `Summary,Issue key,Labels,Labels\r\nGuest mode,APP-7,team,servant-${epic.number}\r\n"Sign-in fails, sometimes",APP-8,servant-${bug.number},\r\nSomething else,APP-9,other,\r\n`);
    await run(["jira-keys", jiraFile]);
    assert.deepEqual([(await phoneCall("GET", `/v1/todos/${epic.id}`)).todo.jiraKey, (await phoneCall("GET", `/v1/todos/${bug.id}`)).todo.jiraKey], ["APP-7", "APP-8"]);
    await run(["jira-export", csvFile]);
    assert.match(fs.readFileSync(csvFile, "utf8"), new RegExp(`\\r\\nAPP-8,${bug.number},${epic.number},`), "the next export updates the issue it became");
    // File drop: a file bigger than one chunk goes up through the tool, a second copy keeps the first, and the command
    // line prints only the name it got. A folder is refused with how to zip it.
    const zip = path.join(home, "repo.zip");
    const bytes = Buffer.alloc(3 * 1024 * 1024 + 12345); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) % 251;
    fs.writeFileSync(zip, bytes);
    assert.deepEqual(await text("drop_file", { path: zip }), { saved: "repo.zip", bytes: bytes.length, note: "Saved in the file drop folder on the server's computer" });
    assert.ok(fs.readFileSync(path.join(dropDir, "repo.zip")).equals(bytes), "the bytes arrive whole");
    assert.equal(await run(["drop", zip]), "repo 2.zip\n");
    assert.ok(fs.readFileSync(path.join(dropDir, "repo.zip")).equals(bytes), "the first copy is untouched");
    const folder: any = await client.callTool({ name: "drop_file", arguments: { path: home } });
    assert.ok(folder.isError && /Zip it first/.test(folder.content[0].text), "a folder is refused");
    // A one-time code: the tool waits while the phone sees the request and answers it; the tool gets the code once.
    const asked = client.callTool({ name: "request_code", arguments: { label: "Login.gov sign-in", hint: "Texted to the number ending 0000" } });
    let waiting: any[] = [];
    for (let i = 0; i < 100 && !waiting.length; i++) { await new Promise(r => setTimeout(r, 50)); waiting = (await phoneCall("GET", "/v1/code-requests")).requests; }
    assert.equal(waiting[0]?.device, "Test laptop", "the phone sees which device is waiting");
    assert.equal(waiting[0]?.label, "Login.gov sign-in");
    await phoneCall("POST", `/v1/code-requests/${waiting[0].id}/answer`, { code: "554100" });
    const got: any = await asked;
    assert.ok(!got.isError, got.content?.[0]?.text);
    assert.deepEqual(JSON.parse(got.content[0].text), { code: "554100" });
    assert.deepEqual((await phoneCall("GET", "/v1/code-requests")).requests, [], "nothing is left waiting");
    // A revoked device stops working right away.
    const devs = (await phoneCall("GET", "/v1/devices")).devices || [];
    const laptop = devs.find((d: any) => d.label === "Test laptop" || d.name === "Test laptop");
    assert.ok(laptop, `the linked laptop shows in the owner's devices: ${JSON.stringify(devs.map((d: any) => d.label))}`);
    {
      await phoneCall("DELETE", `/v1/devices/${laptop.id}`);
      const after: any = await client.callTool({ name: "list_conversations", arguments: {} });
      assert.ok(after.isError, "revoked device is refused");
    }
  } finally {
    await client.close(); await srv[["shut", "down"].join("")]?.();
    fs.rmSync(data, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(dropDir, { recursive: true, force: true });
  }
});
