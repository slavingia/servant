// Each person's agent as its own user of this computer (docs/aws.md). Where the server is set up that way, SERVANT_RUN_AS
// is the command that starts another one as a person's user ("sudo -n .../as-person", deploy/aws/bin/as-person), and
// everything the agent writes or runs for someone goes through it: mote, git, the install, the development server, the
// checks. None of it then runs as the user that can read Servant's data, or as another person's.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const separate = () => !!process.env.SERVANT_RUN_AS;
/** Where a person's own files are. */
export const personDir = person => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(person || "")) throw new Error("There is no person to run this as");
  return path.join(process.env.SERVANT_PEOPLE || "/srv/servant/people", person);
};

/** spawn(), as `person` where people are kept apart; plain spawn() elsewhere. Throws rather than run as the server. */
export function spawnAs(person, command, args, { cwd, env = process.env, ...options } = {}) {
  if (!separate()) return spawn(command, args, { cwd, env, ...options });
  personDir(person);
  // The environment goes in a file: some of it is the person's own, and nothing with more rights than theirs may start with it.
  const file = path.join(process.env.SERVANT_RUN_AS_DIR || os.tmpdir(), `env-${crypto.randomBytes(12).toString("hex")}`);
  fs.writeFileSync(file, Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join("\0"), { mode: 0o600, flag: "wx" });
  const [first, ...rest] = process.env.SERVANT_RUN_AS.split(" ");
  const child = spawn(first, [...rest, person, file, cwd || "/", command, ...args], { ...options, cwd: "/", env: { PATH: "/usr/sbin:/usr/bin:/sbin:/bin" } });
  const tidy = () => fs.rmSync(file, { force: true });
  child.once("error", tidy); child.once("exit", tidy);
  return child;
}

/** The ports a person's development servers may use, [first, last], or null for any. The firewall keeps others out of them. */
export function portsOf(person) {
  if (!separate() || process.env.SERVANT_RUN_AS_ANY_PORT) return null; // tests have one user for everyone
  const at = fs.statSync(personDir(person)).uid - 20_000;
  if (at < 0 || at >= 400) throw new Error("This person has no ports of their own");
  return [10_000 + at * 50, 10_049 + at * 50];
}
