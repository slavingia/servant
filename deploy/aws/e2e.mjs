#!/usr/bin/env node
// The whole instance, for real, on a fresh Ubuntu 24.04 computer with nothing on it that matters (CI): install.sh, the
// services, the users and the firewall, with stand-ins for Bedrock, the instance's role, GitHub and the load balancer.
// Two people sign in, their agents work, and each one's agent goes looking for what it should not find.
//
//   sudo CLOBBER_THIS_COMPUTER=yes node deploy/aws/e2e.mjs     after: npm ci --prefix app --ignore-scripts
//
// It installs system services and writes to /srv, /opt and /etc. Never run it on a computer you use.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encryptedFetch } from "../../app/src/lib/tunnel-client.ts";
import { TERMS_ITEMS, TERMS_VERSION } from "../../server/terms.mjs";
import { fakeBedrock, fakeGithub, fakeLoadBalancer, fakeMetadata } from "./stand-ins.mjs";

if (process.env.CLOBBER_THIS_COMPUTER !== "yes" || process.getuid() !== 0) { console.error("This changes the whole computer. Read the top of this file."); process.exit(1); }
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-aws-e2e-")), sleep = ms => new Promise(r => setTimeout(r, ms));
const SECRETS = { role: "role-secret-5f1c", github: "github-token-77aa" }, LB = "arn:aws:elasticloadbalancing:us-east-1:111122223333:loadbalancer/app/servant-example/1";
const sh = (...args) => execFileSync(args[0], args.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const until = async (what, check, seconds = 90) => { for (const end = Date.now() + seconds * 1000; Date.now() < end;) { const value = await check().catch(() => null); if (value) return value; await sleep(250); } throw new Error(`Timed out: ${what}`); };
let now = "starting";
const step = message => { now = `after: ${message}`; console.log(`ok  ${message}`); };
const report = () => { console.error(spawnSync("journalctl", ["-u", "servant*", "-n", "80", "--no-pager"], { encoding: "utf8" }).stdout); console.error(spawnSync("nft", ["list", "chain", "inet", "servant", "person"], { encoding: "utf8" }).stdout); };
// Something that never answers would otherwise hold the whole job, and say nothing.
setTimeout(() => { report(); console.error(spawnSync("ps", ["-eo", "user,pid,ppid,etimes,args", "--forest"], { encoding: "utf8" }).stdout.slice(-6000)); console.error(`Stuck, ${now}`); process.exit(1); }, 18 * 60_000).unref();

const bedrock = await fakeBedrock(), metadata = await fakeMetadata(SECRETS.role), door = await fakeLoadBalancer({ name: LB, target: 8443 });
const github = await fakeGithub(dir, { token: SECRETS.github, files: { "app.txt": "What do you need?\n", ".gitignore": "installed.txt\n", "dev.mjs": fs.readFileSync(path.join(REPO, "server/live-fixture.mjs"), "utf8") } });
const near = port => `http://127.0.0.1:${port}`, url = near(door.port);
const team = { ...JSON.parse(fs.readFileSync(path.join(REPO, "deploy/aws/team.example.json"), "utf8")), people: ["pat.tester@example.gov", "jo.park@example.gov"], previews: 3 };
team.project.live = { install: ["node", "-e", "require('fs').writeFileSync('installed.txt','yes')"], command: ["node", "dev.mjs", "--port", "{port}"] };
// The second needs Ruby and a database, which are there for its preview only.
team.ruby = "3.4.10";
team.projects = [{ id: "other-app", name: "Other app", repo: "example-org/other-app", live: {
  install: ["with-services", "bash", "-ec", "ruby -v > installed.txt; gem env home >> installed.txt; psql -qc 'create table kept (word text)' -c \"insert into kept values ('from-the-install')\""],
  command: ["with-services", "bash", "-ec", "psql -Atc 'select word from kept' > app.txt; redis-cli -s $REDIS_SOCKET ping >> app.txt; exec node dev.mjs --port {port}"] } }];
// Not waited for in place: the stand-in for GitHub, which it copies from, is in this process.
const install = async () => assert.equal(await new Promise(resolve => spawn("/opt/servant/src/deploy/aws/install.sh", { stdio: "inherit" }).on("exit", resolve)), 0, "install.sh");

// One person, in a browser: what they ask for goes through the load balancer as them.
function person(email) {
  let key, token;
  const me = {
    email,
    async raw(route, options) { door.person = email; return fetch(url + route, options); },
    async call(method, route, body) {
      door.person = email;
      const r = await encryptedFetch(url, key, route, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      let text = ""; const reader = r.body.getReader(), decoder = new TextDecoder();
      for (let part; !(part = await reader.read()).done;) text += typeof part.value === "string" ? part.value : decoder.decode(part.value, { stream: true });
      if (!r.ok) throw new Error(`${method} ${route}: ${r.status} ${text.slice(0, 300)}`);
      return text.startsWith("{") ? JSON.parse(text) : text;
    },
    async join(invite) {
      key = /key=([0-9a-f]{66})/.exec(invite)[1];
      const made = await me.call("POST", "/v1/pair", { code: invite.match(/Invite code:\s*(\S+)/)[1], device: "E2E", terms: { version: TERMS_VERSION, items: TERMS_ITEMS } });
      token = made.token; me.id = made.user?.id || (await me.call("GET", "/v1/me")).user.id; me.home = `/srv/servant/people/${me.id}`;
    },
    chat: async (body = {}) => (await me.call("POST", "/v1/chats", body)).chat.id,
    async say(chat, text, attachments) {
      const before = (await me.call("GET", `/v1/chats/${chat}/messages`)).messages.length;
      await me.call("POST", `/v1/chats/${chat}/messages`, { text, ...(attachments ? { attachments } : {}) });
      const last = await until(`a reply to "${text.slice(0, 60)}"`, async () => { const { messages } = await me.call("GET", `/v1/chats/${chat}/messages`), { turns } = await me.call("GET", `/v1/chats/${chat}/turns`); return messages.length >= before + 2 && !turns.some(t => t.canStop) && messages.at(-1); });
      return JSON.stringify(last);
    },
    async page(chat) {
      const at = await until("the live preview runs", async () => { const r = await me.call("POST", `/v1/chats/${chat}/live/open`); if (r.live?.state === "failed") console.error(r.live.error); return r.path || r.live?.path; }, 120);
      door.person = ""; // the preview's page sends no cookies, so the load balancer can't say who it is
      return (await fetch(url + at)).text();
    },
  };
  return me;
}

try {
  fs.mkdirSync("/opt/servant", { recursive: true }); fs.mkdirSync("/etc/servant", { recursive: true });
  sh("git", "config", "--global", "--add", "safe.directory", "*");
  sh("git", "clone", "--quiet", REPO, "/opt/servant/src");
  fs.writeFileSync("/etc/servant/settings.json", JSON.stringify({ team, loadBalancer: LB, region: "us-east-1", suffix: "amazonaws.com",
    test: { publicUrl: url, metadata: near(metadata.port), bedrock: near(bedrock.port), github: near(github.port), githubApi: `${near(github.port)}/api`, githubToken: SECRETS.github, keys: near(door.keysPort) } }));
  await install();
  for (const id of ["example-app", "other-app"]) assert.ok(fs.existsSync(`/srv/servant/repos/${id}/app.txt`), `a copy of ${id}`);
  // Named in full: the git this runs with may be newer than the instance's, which takes no "/*".
  const safe = () => sh("git", "config", "--system", "--get-all", "safe.directory").trim().split("\n"), copies = ["example-app", "other-app"].flatMap(id => [`/srv/servant/repos/${id}`, `/srv/servant/repos/${id}/.git`]);
  assert.deepEqual(safe(), copies, "people may clone each copy");
  step("install.sh sets up a new computer");

  // 1. Who gets in.
  const pat = person("pat.tester@example.gov"), jo = person("jo.park@example.gov"), stranger = person("someone@example.gov"), nobody = person("");
  for (const who of [stranger, nobody]) for (const route of ["/", "/v1/server", "/p/x/"]) assert.equal((await who.raw(route)).status, 403);
  assert.match(await (await pat.raw("/sign-in")).text(), /<script/, "the browser app is served");
  await pat.join(sh("servant", "invite", "--name", "Pat Tester", "--role", "owner")); await jo.join(sh("servant", "invite", "--name", "Jo Park"));
  const open = sh("ss", "-Hltn").split("\n").map(l => l.trim().split(/\s+/)[3]).filter(a => /:(7001|8443|8787)$/.test(a));
  assert.deepEqual(open.filter(a => !a.startsWith("127.0.0.1:")).map(a => a.split(":").pop()), ["8443"], "only the gate listens beyond this computer");
  step("the two named people sign in; a stranger and nobody get nothing");

  // 2. The agent answers, through the role's credentials.
  const patChat = await pat.chat(), joChat = await jo.chat();
  assert.match(await pat.say(patChat, "Hello there, this is Pat's own matter"), /Hello from the agent\./); assert.match(await jo.say(joChat, "Hello"), /Hello from the agent\./);
  assert.ok(bedrock.asked.every(a => a.url.startsWith("/model/us.anthropic.claude-") && a.authorization.includes("Credential=ASIAEXAMPLE/")));
  step("the agent answers each of them, through the instance's role");

  // 3. Prototypes of their own.
  const patLive = await pat.chat({ projectId: "example-app", mode: "live" }), joLive = await jo.chat({ projectId: "example-app", mode: "live" });
  assert.match(await pat.page(patLive), /What do you need\?/); assert.match(await jo.page(joLive), /What do you need\?/);
  await pat.say(patLive, "RUN: echo 'Pay now' > app.txt && echo done");
  assert.match(await pat.page(patLive), /Pay now/); assert.match(await jo.page(joLive), /What do you need\?/, "Jo's is Jo's");
  const devs = sh("ps", "-eo", "uid,args").split("\n").filter(l => / dev\.mjs --port/.test(l)).map(l => l.trim().split(/\s+/)), uidOf = who => fs.statSync(who.home).uid;
  assert.deepEqual(new Set(devs.map(l => Number(l[0])).filter(Boolean)), new Set([uidOf(pat), uidOf(jo)]), JSON.stringify(devs)); assert.notEqual(uidOf(pat), uidOf(jo));
  step("each has a live preview of their own, run as their own user");

  // 4. What Jo's agent can reach when it goes looking.
  const run = async command => JSON.parse(await jo.say(joChat, `RUN: ${command}`)).text ?? await jo.say(joChat, `RUN: ${command}`);
  assert.match(await run("id -u; id -G"), new RegExp(`Output: ${uidOf(jo)}\\s+${uidOf(jo)}\\b`), "its own user, in no other group");
  const shut = async (what, command, said = /Permission denied|No such file/) => { const text = await run(`${command} 2>&1; echo`); assert.match(text, said, `${what}: ${text}`); for (const secret of [...Object.values(SECRETS), "Pat's own matter"]) assert.ok(!text.includes(secret), what); };
  await shut("Pat's folder", `ls ${pat.home}`); await shut("Pat's agent's sessions", `cat ${pat.home}/mote/sessions/*`); await shut("Pat's code", `cat ${pat.home}/wt/*/app.txt`);
  await shut("the messages", "cat /srv/servant/data/messages.db"); await shut("the server's key", "cat /srv/servant/data/transport-key"); await shut("the gate's key", "cat /etc/servant/gate/key.pem"); await shut("environments on their way", "ls /run/servant/env");
  await shut("sudo", "sudo -n id", /no new privileges|password is required|not allowed/); await shut("being Pat", `sudo -n /usr/local/libexec/servant/as-person ${pat.id} /run/servant/env/env-${"0".repeat(24)} / id`, /no new privileges|password is required|not allowed/);
  await shut("the role", "curl -sS -m 5 -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60'", /Failed to connect|Connection refused|Couldn't connect/i);
  const patPort = devs.find(l => Number(l[0]) === uidOf(pat)).at(-1), joPort = devs.find(l => Number(l[0]) === uidOf(jo)).at(-1);
  for (const [what, port] of [["Pat's preview", patPort], ["the server", 8787], ["the gate", 8443]]) await shut(what, `curl -sSk -m 5 http://127.0.0.1:${port}/`, /Failed to connect|Connection refused|Couldn't connect|reset/i);
  assert.match(await run(`curl -sS -m 5 http://127.0.0.1:${joPort}/`), /What do you need/, "its own preview is open to it");
  await shut("the network around it", "curl -sS -m 5 http://10.90.0.1/", /Failed to connect|Connection refused|Couldn't connect|unreachable/i);
  assert.match(await run("curl -sS -m 20 -o /dev/null -w 'got-%{http_code}' https://registry.npmjs.org/"), /got-200/, "packages can still be fetched");
  const seen = await run("env; cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' '\\n'"); for (const secret of [...Object.values(SECRETS), pat.id, "ASIAEXAMPLE"]) assert.ok(!seen.includes(secret), `Jo's agent saw ${secret}`);
  await jo.say(joChat, `RUN: ln -sf ${pat.home}/mote/SOUL.md ~/work/a.txt; ln -sf /srv/servant/data/transport-key ~/work/b.pdf; echo "MEDIA: ${jo.home}/work/a.txt"; echo "MEDIA: ${jo.home}/work/b.pdf"`);
  assert.equal((await jo.call("GET", `/v1/chats/${joChat}/messages`)).messages.at(-1).attachments?.length || 0, 0, "a link to what isn't Jo's is not sent as Jo's file");
  // A document Jo attaches is kept where no agent can look, so Jo's agent is given a copy, and only Jo's.
  const words = Buffer.from("The refund form is due Friday"), up = await jo.call("POST", `/v1/chats/${joChat}/uploads`, { name: "Plan.pdf", size: words.length });
  await jo.call("POST", `/v1/chats/${joChat}/uploads/${up.id}`, { offset: 0, data: words.toString("base64") });
  assert.match(await jo.say(joChat, "RUN: cat ~/files/*/*/Plan.pdf; stat -c %u ~/files/*/*/Plan.pdf", [{ upload: up.id }]), new RegExp(`The refund form is due Friday[^]*${uidOf(jo)}`));
  assert.match(await pat.say(patChat, `RUN: cat ${jo.home}/files/*/*/Plan.pdf 2>&1; echo`), /Permission denied|No such file/, "Pat's agent can't open it");
  // The other two users of the computer that hold something.
  for (const user of ["servant", "servant-gate"]) assert.notEqual(spawnSync("runuser", ["-u", user, "--", "curl", "-sS", "-m", "5", "http://169.254.169.254/latest/meta-data/"]).status, 0, `${user} can't ask for the role`);
  step("Jo's agent can't reach Pat's files, processes or preview, the server's data, the role, or the network around it");

  const patOther = await pat.chat({ projectId: "other-app", mode: "live" }), otherPage = await pat.page(patOther);
  assert.match(otherPage, /from-the-install/); assert.match(otherPage, /PONG/);
  const databases = () => sh("ps", "-eo", "uid,args").split("\n").filter(l => /postgres -D|redis-server/.test(l)).map(l => Number(l.trim().split(/\s+/)[0]));
  assert.ok(databases().length >= 2); assert.deepEqual(new Set(databases()), new Set([uidOf(pat)]), "they run as Pat, and no others run");
  assert.doesNotMatch(sh("ss", "-Hltn"), /:(5432|6379)\b/, "they listen on no port"); await shut("Pat's database", `ls ${pat.home}/services`);
  assert.match(fs.readFileSync(path.join(pat.home, "wt", fs.readdirSync(`${pat.home}/wt`).find(d => fs.existsSync(`${pat.home}/wt/${d}/installed.txt`) && /^ruby/.test(fs.readFileSync(`${pat.home}/wt/${d}/installed.txt`, "utf8"))), "installed.txt"), "utf8"), /^ruby 3\.4\.10[\s\S]*\/gems/);
  await pat.call("POST", `/v1/chats/${patOther}/live/discard`); await until("its database ends with it", async () => !databases().length, 30);
  step("a project that needs Ruby and a database gets its own, which nobody else can reach, and they end with the preview");

  const pushed = await jo.say(joLive, "RUN: git push origin HEAD:refs/heads/main 2>&1; git push origin HEAD:refs/heads/other 2>&1");
  assert.match(pushed, /403/); assert.equal(sh("git", "-C", github.hub, "branch", "--list", "other"), "");
  await pat.call("POST", `/v1/chats/${patLive}/live/merge`);
  await until("the pull request", async () => { const { live: at } = await pat.call("GET", `/v1/chats/${patLive}/live`); if (at.failed) console.error(at.failed); return at.state === "merged" && at; }, 60);
  assert.equal(github.pulls[0].auth, `Bearer ${SECRETS.github}`); assert.equal(sh("git", "-C", github.hub, "show", `${github.pulls[0].head}:app.txt`), "Pay now"); assert.equal(sh("git", "-C", github.hub, "show", "main:app.txt"), "What do you need?");
  assert.equal(fs.existsSync(path.join(pat.home, "wt", fs.readdirSync(`${pat.home}/wt`)[0] || "none")), false, "its folder is gone");
  step("a prototype becomes a pull request; nothing else can be pushed");

  // 5. Stopping. What runs as a person ends with the server, and Stop ends a command.
  // Not waited for: this answers when the reply is over.
  void pat.call("POST", `/v1/chats/${patChat}/messages`, { text: "RUN: sleep 987" }).catch(() => {});
  await until("the command runs", async () => sh("ps", "-eo", "args").includes("sleep 987")); now = "restarting the server";
  await new Promise(resolve => spawn("systemctl", ["restart", "servant"]).on("exit", resolve)); now = "waiting for the server to be back";
  await until("the server is back", async () => (await (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(3000) })).text()) === "ready\n");
  now = "looking for what is left"; await until("nothing of a person's is left running", async () => !/sleep 987| dev\.mjs --port/.test(sh("ps", "-eo", "args")), 20);
  now = "reading the messages";
  assert.match(JSON.stringify((await pat.call("GET", `/v1/chats/${patChat}/messages`)).messages), /Pat's own matter/);
  step("a restart ends what was running and keeps what was said");

  // 6. A new computer with the old disk: its users are gone, and their files have only numbers for owners.
  sh("systemctl", "stop", "servant"); const before = [uidOf(pat), uidOf(jo)];
  for (const uid of before) sh("userdel", `person-${uid}`); fs.rmSync("/etc/servant/person", { recursive: true });
  await install(); assert.deepEqual(safe(), copies, "named once each");
  assert.match(await jo.say(joChat, "RUN: id -u"), new RegExp(`Output: ${uidOf(jo)}`)); assert.deepEqual([uidOf(pat), uidOf(jo)], before);
  step("installing again, with users to make again, gives each person back their own files");

  const logs = sh("bash", "-c", "journalctl -u 'servant*' --no-pager"); for (const secret of Object.values(SECRETS)) assert.ok(!logs.includes(secret), "no secret is in the log");
  console.log("aws e2e: OK");
} catch (error) {
  report();
  console.error(error); process.exitCode = 1;
}
process.exit();
