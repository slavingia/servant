// What stands between the model and a shell command (docs/entitlements.md, "Built-in entitlements"). mote has no
// hook, and needs none: it runs each command with bash, and bash reads the file named in BASH_ENV first. Servant
// names this one for every reply of the full agent. It does two things, and only for a command mote itself started:
//
//   1. The person's own variables win. mote puts its home's secrets over the environment, so a team token kept in
//      the home would hide the token a person connected. Servant sends each of theirs twice (NAME and
//      SERVANT_OWN_NAME), and here theirs is put back.
//   2. With the built-in entitlements checked, Servant is sent the command and asked whether this person's agent may
//      run it (server.mjs reads it with agent-capabilities.mjs, and may wait for their manager). Anything but a yes
//      ends the shell before the command starts, with Servant's words as its output. It fails closed: no answer is a no.
//
// A script the command runs reads this file too and does nothing: only mote sets MOTE_CMD. A mote the command
// starts sets it again, so its commands are asked about as well.
import fs from 'node:fs';
import path from 'node:path';

export const UNASKED = "Servant couldn't be asked whether this is allowed, so it wasn't done. Tell the person, and try again in a moment.";

// The wait is longer than Servant ever holds a question for a manager (15 minutes at most), so Servant's own answer
// is the one that arrives. The question never goes through a proxy: with the network gate on, the proxy variables
// point at the gate. The command travels on standard input, so its length is never a problem.
export const GUARD_SHELL = `# Written by Servant (server/agent-guard.mjs) and written again when it starts. Edits here are lost.
if [ -n "\${MOTE_CMD+x}" ]; then
  for __servant_name in \${!SERVANT_OWN_@}; do
    export "\${__servant_name#SERVANT_OWN_}=\${!__servant_name}"
  done
  unset __servant_name
  if [ -n "\${SERVANT_DOOR:-}" ]; then
    __servant_said="$(printf '%s' "$MOTE_CMD" | curl --silent --noproxy '*' --max-time 960 --write-out '\\n%{http_code}' --data-urlencode "token=\${SERVANT_TURN_TOKEN:-}" --data-urlencode "cwd=$PWD" --data-urlencode 'command@-' "http://127.0.0.1:\${SERVANT_DOOR}/use" 2>/dev/null)"
    if [ "\${__servant_said##*$'\\n'}" != 200 ]; then
      __servant_said="\${__servant_said%$'\\n'*}"
      printf '%s\\n' "\${__servant_said:-${UNASKED}}"
      exit 126
    fi
    unset __servant_said
  fi
fi
`;

/** The guard as a file in `dir`, for BASH_ENV. Written when it is missing or is not exactly this text. It holds no secret, and the agent may be another user: anyone who can open the folder can read it. */
export function guardFile(dir) {
  const file = path.join(dir, 'guard.sh');
  let current = '';
  try { current = fs.readFileSync(file, 'utf8'); } catch { /* first start */ }
  if (current !== GUARD_SHELL) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${file}.${process.pid}.new`, GUARD_SHELL, { mode: 0o644 });
    fs.chmodSync(`${file}.${process.pid}.new`, 0o644); // whatever the server's umask is
    fs.renameSync(`${file}.${process.pid}.new`, file);
  }
  return file;
}
