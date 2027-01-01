// For tests: stands in for deploy/aws/bin/as-person. Same arguments (person, environment file, folder, command), same
// user of the computer, and a list of who ran what.
import fs from "node:fs";
import path from "node:path";

export function fakeAsPerson(t, dir, { agent } = {}) {
  const people = path.join(dir, "people"), log = path.join(dir, "ran-as"), script = path.join(dir, "as-person.mjs");
  fs.mkdirSync(people, { recursive: true }); fs.writeFileSync(log, "");
  fs.writeFileSync(script, `import fs from "node:fs"; import path from "node:path"; import { spawn } from "node:child_process";
const [person, file, cwd, command, ...args] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(file, "utf8").split("\\0").map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
fs.appendFileSync(${JSON.stringify(log)}, [person, command, ...args].join(" ") + "\\n");
for (const d of ["repos", "wt", "mote"]) fs.mkdirSync(path.join(${JSON.stringify(people)}, person, d), { recursive: true });
if (env.MOTE_HOME) env.MOTE_HOME = path.join(${JSON.stringify(people)}, person, "mote");
const child = spawn(command, args, { cwd, env, stdio: "inherit" });
child.on("error", error => { console.error(error.message); process.exit(127); }); child.on("exit", code => process.exit(code ?? 1));
`);
  Object.assign(process.env, { SERVANT_RUN_AS: `${process.execPath} ${script}`, SERVANT_PEOPLE: people, SERVANT_RUN_AS_DIR: dir, SERVANT_RUN_AS_ANY_PORT: "1", ...(agent ? { SERVANT_AGENT_USER: agent } : {}) });
  t.after(() => { for (const name of ["SERVANT_RUN_AS", "SERVANT_PEOPLE", "SERVANT_RUN_AS_DIR", "SERVANT_RUN_AS_ANY_PORT", "SERVANT_AGENT_USER"]) delete process.env[name]; });
  return { people, ran: () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
}
