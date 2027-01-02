#!/usr/bin/env node
// team.json, the one short file about a team, in three places:
//   node settings.mjs check|get|line team.json    on your computer, for deploy.sh
//   node settings.mjs door team.json              who asks people to sign in: "cognito", or "servant" with "signIn"
//   node settings.mjs fetch                       on the server, as root: the stack's settings into /etc/servant
//   node settings.mjs projects                    on the server: each project's id and repository, one a line
//   node settings.mjs ruby                        on the server: the version of Ruby the team's projects need, if any
//   node settings.mjs write                       on the server, as "servant": Servant's own settings from them
// Running it again changes what the team file names and leaves the rest, such as people added in the app.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { call, roleCredentials } from "./sign.mjs";
import { signInSettings } from "../../server/oidc.mjs";

const EMAIL = /^[^\s@"'\\,]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i, HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const ETC = "/etc/servant", HOME = "/srv/servant", LIB = "/opt/servant/src/deploy/aws";

/** The team's projects: one as "project", or several as "projects". */
export const projectsOf = team => [...(team?.project ? [team.project] : []), ...(Array.isArray(team?.projects) ? team.projects : [])];

/** Servant's own sign-in settings from the team's (docs/login-gov.md). The key is made on the server by install.sh. */
const signInOf = team => ({ ...team.signIn, allow: team.signIn.allow ?? team.people, keyFile: "sign-in.pem" });
const signInCheck = team => signInSettings({ publicUrl: `https://${team.domain}`, signIn: signInOf(team) });
/** Who asks people to sign in. Servant only when its settings are whole: with any doubt, the load balancer still asks. */
export function doorOf(team) {
  if (!team?.signIn || typeof team.signIn !== "object" || Array.isArray(team.signIn)) return "cognito";
  const set = signInCheck(team);
  return set.on && !set.problem ? "servant" : "cognito";
}

/** What is wrong with a team file, in words; an empty list when nothing is. */
export function problems(team) {
  const wrong = [], need = (ok, message) => { if (!ok) wrong.push(message); };
  if (!team || typeof team !== "object" || Array.isArray(team)) return ["it isn't a JSON object"];
  const { people } = team, projects = projectsOf(team);
  need(typeof team.name === "string" && /^[^"\\\n]{1,60}$/.test(team.name), '"name": what to call the server');
  need(/^[a-z][a-z0-9-]{1,30}$/.test(team.stack || ""), '"stack": lowercase letters, digits and dashes, such as "servant-example". Everything in the account is named after it');
  need(/^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(team.region || ""), '"region": such as "us-east-1"');
  need(HOST.test(team.domain || ""), '"domain": the address people will open, such as "servant.example.gov"');
  need(!!team.hostedZoneId !== !!team.certificateArn, 'either "hostedZoneId" (the domain\'s zone in Route 53) or "certificateArn" (a certificate for it in ACM)');
  need(Array.isArray(people) && people.length > 0 && people.length <= 200 && people.every(p => typeof p === "string" && EMAIL.test(p)), '"people": the email address of everyone who may sign in');
  need(!Array.isArray(people) || new Set(people.map(p => String(p).toLowerCase())).size === people.length, '"people": someone is listed twice');
  // Their entries in the stack are named with letters and digits only.
  need(!Array.isArray(people) || new Set(people.map(p => String(p).toLowerCase().replace(/[^a-z0-9]/g, ""))).size === people.length, '"people": two addresses differ only in their dots or dashes. Use another address for one');
  need(/^(us|us-gov)\.anthropic\.claude-[a-z0-9.:-]+$/.test(team.model || ""), '"model": a Claude inference profile on Bedrock that stays in the United States, such as "us.anthropic.claude-opus-5-5"');
  need(!team.projects || Array.isArray(team.projects), '"projects": a list');
  for (const project of projects) {
    if (!project || typeof project !== "object") { need(false, '"projects": each is an object, like "project"'); continue; }
    need(/^[a-z0-9][a-z0-9-]{0,50}$/.test(project.id || ""), '"project.id": lowercase letters, digits and dashes');
    need(/^[\w.-]+\/[\w.-]+$/.test(project.repo || ""), '"project.repo": owner/name on GitHub');
    need(!project.workflow || project.workflow === "pr", '"project.workflow": only "pr" here. The server can open pull requests and can\'t push to main');
  }
  need(team.ruby === undefined || /^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(team.ruby), '"ruby": a whole version, such as "3.4.10"');
  if (team.signIn !== undefined) {
    const set = team.signIn, whole = !!set && typeof set === "object" && !Array.isArray(set);
    need(whole, '"signIn": an object (docs/aws.md)');
    if (whole) {
      const extra = Object.keys(set).filter(k => !["issuer", "clientId", "allow", "name", "requirePiv", "acrValues"].includes(k));
      need(!extra.length, `"signIn": "${extra[0]}" isn't a setting here. To go back to Cognito, take "signIn" out`);
      const why = signInCheck(team).problem; need(!why, `"signIn": ${why}`);
    }
  }
  need(team.deploySubject === undefined || /^repo:[\w.@-]+\/[\w.@-]+:environment:[\w-]+$/.test(team.deploySubject), '"deploySubject": such as "repo:example-org/servant:environment:aws", with no wildcards');
  need(team.deployProvider === undefined || /^arn:[\w-]+:iam::\d{12}:oidc-provider\/token\.actions\.githubusercontent\.com$/.test(team.deployProvider), '"deployProvider": the ARN of the account\'s provider for token.actions.githubusercontent.com');
  for (const key of ["id", "repo"]) need(new Set(projects.map(p => String(p?.[key]).toLowerCase())).size === projects.length, `"projects": two have the same "${key}"`);
  for (const key of ["key", "token", "secret", "password"]) need(!(key in team) && !projects.some(p => p && typeof p === "object" && key in p), `"${key}" doesn't belong in this file (docs/aws.md)`);
  need(JSON.stringify(team).length < 3200, "it is too long: 3200 characters at most");
  return wrong;
}

const read = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return null; throw new Error(`${file} could not be read: ${error.message}`); } };
const write = (file, value, mode = 0o600) => { fs.writeFileSync(`${file}.new`, `${JSON.stringify(value, null, 2)}\n`, { mode }); fs.renameSync(`${file}.new`, file); };

/** The settings of the team's agent, copied into its folder at each start (bin/as-person). */
export function agentHome(team) {
  return {
    config: { owner: team.name, learn_after: 0, provider: "anthropic", model: team.model },
    soul: `You are the one agent everyone at ${team.name} shares. You help them try out changes to ${projectsOf(team).map(p => p.name || p.id).join(" and ") || "their work"}.

- Your memory is the team's. Keep there what the next person would need: decisions, how the projects work, what was tried. What is true of one person, such as how they like answers, goes in their own file in users/.
- A chat can be private. Don't repeat what someone said in one to anyone else, don't put it in the team's memory unless they ask, and don't read other chats' sessions.
- Use plain words. Say what changed and which screen to look at.
- Sample data only. If someone pastes what looks like real personal information, don't use it, and tell them to delete the message.
- Follow the project's AGENTS.md.
- The project's checkout named in a note is shared and can't be changed from here. In a live prototype, work in the folder you start in. Elsewhere, make your own copy first: git clone --shared <checkout> ~/work/<name>
- Changes reach GitHub only as a pull request from a live prototype, with the app's Merge button.
- If someone finds a security problem, tell them to report it the way the project's SECURITY.md says, and don't demonstrate it.
`,
  };
}

/** Servant's config.json and projects.json. `memoryGb` is this computer's. */
export function configure({ team, publicUrl, data, memoryGb }) {
  const configFile = path.join(data, "config.json"), config = read(configFile) || {}, projects = projectsOf(team);
  write(configFile, {
    agentName: "Agent", ...config, name: team.name, publicUrl, webUrl: publicUrl, joinUrl: publicUrl, discovery: "off", discoveryUrl: "",
    // 3, software engineer: may prototype the app. Nobody merges from here; a pull request is opened and reviewed as usual.
    defaultAgentTier: team.defaultAgentTier ?? config.defaultAgentTier ?? 3, agentAccess: "full",
    // A development server for a large app needs up to 3 GB. 4 GB is left for the system, the server and the agents.
    livePrototypes: { ...config.livePrototypes, max: team.previews ?? Math.max(1, Math.floor((memoryGb - 4) / 3)), idleMinutes: 20, marks: `${HOME}/marks`, gh: `${LIB}/bin/gh` },
    emailVerification: config.emailVerification ?? { enabled: false },
    // The team file decides this one, both ways: the gate goes by it too (gate.mjs).
    signIn: doorOf(team) === "servant" ? signInOf(team) : undefined,
    agent: { ...config.agent, command: "/opt/servant/mote/bin/mote", home: `${ETC}/person`, envFile: `${ETC}/agent.env`, cwd: `${HOME}/agent` },
  });
  if (!projects.length) return;
  const file = path.join(data, "projects.json"), all = read(file) || { people: {}, projects: [] };
  for (const project of projects) {
    const index = all.projects.findIndex(p => p.id === project.id), before = index < 0 ? {} : all.projects[index];
    const list = key => [...new Set([...(before.access?.[key] || []), ...(project.access?.[key] || (key === "write" ? ["*"] : []))])];
    const next = { name: project.id, rules: [], ...before, ...project, workflow: "pr", path: `${HOME}/repos/${project.id}`, owners: [...new Set([...(before.owners || []), ...(project.owners || [])])], access: { merge: list("merge"), write: list("write"), read: list("read") } };
    if (index < 0) all.projects.push(next); else all.projects[index] = next;
  }
  write(file, all);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , what, file, key] = process.argv;
  if (what === "fetch") {
    // Where and who this is comes from the instance's tags; the rest from the one parameter the stack wrote.
    const [region, parameter, suffix] = [process.env.REGION, process.env.PARAMETER, process.env.SUFFIX || "amazonaws.com"];
    const got = await call({ service: "ssm", target: "AmazonSSM.GetParameter", input: { Name: parameter }, region, suffix, credentials: roleCredentials() });
    write(path.join(ETC, "settings.json"), { ...JSON.parse(got.Parameter.Value), region, suffix }, 0o644);
  } else if (what === "projects") {
    for (const p of projectsOf(read(path.join(ETC, "settings.json")).team)) console.log(`${p.id} ${p.repo}`);
  } else if (what === "ruby") {
    console.log(read(path.join(ETC, "settings.json")).team.ruby || "");
  } else if (what === "home") {
    const { team } = read(path.join(ETC, "settings.json")), { config, soul } = agentHome(team);
    fs.mkdirSync(path.join(ETC, "person"), { recursive: true, mode: 0o755 });
    write(path.join(ETC, "person/config.json"), config, 0o644); fs.writeFileSync(path.join(ETC, "person/SOUL.md"), soul, { mode: 0o644 });
    // No key: the broker on localhost signs each request with the instance's role (broker.mjs).
    fs.writeFileSync(path.join(ETC, "agent.env"), "ANTHROPIC_API_KEY=held-by-the-server\nANTHROPIC_BASE_URL=http://127.0.0.1:7001/model\n", { mode: 0o644 });
  } else if (what === "write") {
    const { team, test } = read(path.join(ETC, "settings.json"));
    const kb = Number(/^MemTotal:\s+(\d+)/m.exec(fs.readFileSync("/proc/meminfo", "utf8"))[1]);
    configure({ team, publicUrl: test?.publicUrl || `https://${team.domain}`, data: `${HOME}/data`, memoryGb: kb / 1024 / 1024 });
  } else {
    let team; try { team = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { console.error(`${file} could not be read: ${error.message}`); process.exit(1); }
    if (what === "check") { const wrong = problems(team); if (wrong.length) { console.error(`Fix these in ${file}:\n${wrong.map(w => `  - ${w}`).join("\n")}`); process.exit(1); } }
    else if (what === "get") { const value = key.split(".").reduce((v, k) => v?.[k], team); console.log(Array.isArray(value) ? value.join(",") : value ?? ""); }
    else if (what === "door") console.log(doorOf(team));
    else if (what === "line") console.log(JSON.stringify(team));
    else if (what === "repos") console.log(projectsOf(team).map(p => p.repo).join(", "));
  }
}
