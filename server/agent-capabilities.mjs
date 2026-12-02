// Which built-in entitlement a shell command needs (docs/entitlements.md, "Built-in entitlements").
//
// Four of them: reading files, changing files, reading GitHub, changing GitHub. A fifth, deleting a branch, a tag or a
// repository, is asked for beside the write it is part of and can only ever be allowed once, so it asks every time.
// A shell command is read as carefully as a shell command can be, and the rule is one-sided on purpose: a command
// counts as reading only when every part of it is on a short list of commands known to only read. Anything else
// needs "filesystem write", and anything that talks to GitHub and isn't a known read needs "GitHub write". A wrong
// guess therefore asks for more than was needed, never less.
//
// The agent's shell sends Servant each command before it runs (agent-guard.mjs); Servant reads it here.

export const FS_READ = 'fs-read', FS_WRITE = 'fs-write', GH_READ = 'github-read', GH_WRITE = 'github-write', DELETE = 'delete';
// Asked for in this order, the weightiest first, so a person isn't asked twice for one command when one answer says no.
const ORDER = [DELETE, GH_WRITE, FS_WRITE, GH_READ, FS_READ];
const words = text => new Set(text.split(/\s+/).filter(Boolean));

// Commands that only read, whatever their arguments (output redirection is checked separately).
const READ_ONLY = words(`
ls cat head tail less more grep egrep fgrep rg wc pwd echo printf which whereis type stat file diff cmp tree du df date
env printenv true false test [ sort uniq cut tr jq yq basename dirname realpath readlink id whoami hostname uname
uptime ps column nl tac rev fold strings md5 md5sum shasum sha1sum sha256sum cksum hexdump xxd od comm join paste
seq sleep cd pushd popd export unset set shopt alias history command builtin exit return
`);
// find and sed read unless told otherwise.
const FIND_WRITES = new Set(['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint', '-fprintf', '-fls']);

const GIT_READ = words('status log diff show blame describe rev-parse rev-list ls-files ls-tree cat-file shortlog reflog grep whatchanged name-rev merge-base for-each-ref show-ref count-objects var version help');
// Read GitHub and change files on disk.
const GIT_FETCH = words('fetch pull clone ls-remote');
const GIT_SEND = words('push');
// Reads with these arguments, writes otherwise.
const GIT_READ_FORMS = {
  branch: new Set(['', '-a', '-r', '-v', '-vv', '--list', '--show-current', '-l']), remote: new Set(['', '-v', 'show', 'get-url']), tag: new Set(['', '-l', '--list', '-n']),
  stash: new Set(['list', 'show']), config: new Set(['--get', '--list', '-l', '--get-all', '--get-regexp']), worktree: new Set(['list']), submodule: new Set(['', 'status']),
};
const GH_READ_FORMS = {
  pr: ['view', 'list', 'diff', 'checks', 'status'], issue: ['view', 'list', 'status'], repo: ['view', 'list'],
  run: ['view', 'list', 'watch'], workflow: ['view', 'list'], release: ['view', 'list'], search: null, status: null,
  auth: ['status'], label: ['list'], gist: ['view', 'list'], project: ['view', 'list', 'item-list', 'field-list'],
  cache: ['list'], ruleset: ['view', 'list', 'check'], browse: null, help: null, version: null, variable: ['list', 'get'], secret: ['list'],
};
const GH_FETCH = new Set(['pr checkout', 'repo clone', 'release download', 'run download', 'gist clone']);

// Constructs this reader does not follow into: treated as able to do anything.
const OPAQUE = /\$\(|`|<\(|>\(/;
const WRAPPERS = new Set(['sudo', 'nohup', 'time', 'nice', 'command', 'builtin', 'stdbuf', 'caffeinate']);
const GITHUB_HOST = /(^|[/@.])(github\.com|githubusercontent\.com|ghcr\.io)([/:]|(?=\n?$))/i;
const NAMES_GIT = /(^|[\s;&|(`])(gh|git)\s/;
const lastPart = word => word.slice(word.lastIndexOf('/') + 1);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * The words of a command as a shell would split them: quotes and backslashes read, runs of ; & | as words of their
 * own, a line break kept as part of a word. null when a quote is never closed or the command ends on a backslash.
 */
function shellWords(command) {
  const out = [];
  let token = '', quoted = false, state = ' ', escapedFrom = ' ';
  const emit = () => { if (token || quoted) out.push(token); token = ''; quoted = false; };
  for (let i = 0; i <= command.length; i++) {
    const c = i < command.length ? command[i] : null;
    if (state === "'" || state === '"') {
      if (c === null) return null;
      if (c === state) state = 'a';
      else if (c === '\\' && state === '"') { escapedFrom = state; state = '\\'; }
      else token += c;
    } else if (state === '\\') {
      if (c === null) return null;
      // Inside double quotes a backslash only escapes a quote or another backslash; before anything else it stays.
      if (escapedFrom === '"' && c !== '\\' && c !== '"') token += '\\';
      token += c;
      state = escapedFrom;
    } else if (c === null) emit();
    else if (c === ' ' || c === '\t' || c === '\r') { emit(); state = ' '; }
    else if (state === 'c' && !';&|'.includes(c)) { emit(); state = ' '; i -= 1; }
    else if (';&|'.includes(c)) {
      if (state === 'a') emit();
      token += c; state = 'c';
    } else if (c === "'" || c === '"') { quoted = true; state = c; }
    else if (c === '\\') { escapedFrom = 'a'; state = '\\'; }
    else { token += c; state = 'a'; }
  }
  return out;
}

/** The command split at ; && || | & and line breaks, each part as a list of words. null when it can't be read. */
function segments(command) {
  const all = shellWords(command);
  if (!all) return null;
  const parts = [];
  let current = [];
  for (const word of all) {
    if (/^\n+$/.test(word) || /^[;&|]+$/.test(word)) { if (current.length) parts.push(current); current = []; }
    else current.push(word);
  }
  if (current.length) parts.push(current);
  return parts;
}

const HARMLESS_REDIRECTS = ['2>&1', '>&2', '1>&2', '2>/dev/null', '>/dev/null', '1>/dev/null', '&>/dev/null'];
const redirectsOutput = list => list.some(word => !HARMLESS_REDIRECTS.some(start => word.startsWith(start)) && (/^\d*>>?/.test(word) || /^&>/.test(word)));

/** Without harmless redirections and their targets, so they are not mistaken for arguments. */
function withoutRedirects(list) {
  const out = [];
  let skip = false;
  for (const word of list) {
    if (skip) { skip = false; continue; }
    if (['2>', '>', '1>', '&>'].includes(word)) { skip = true; continue; }
    if (/^\d*[<>]/.test(word) || word.startsWith('&>')) continue;
    out.push(word);
  }
  return out;
}

const shortFlagWith = (arg, letters) => arg.startsWith('-') && !arg.startsWith('--') && [...letters].some(letter => arg.slice(1).includes(letter));

function gitNeeds(args) {
  // Skip options that come before the subcommand (-C dir, -c name=value, --no-pager ...).
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree'].includes(args[i]) ? 2 : 1;
  if (i >= args.length) return [FS_READ];
  const sub = args[i], rest = args.slice(i + 1);
  if (GIT_READ.has(sub)) return [FS_READ];
  if (GIT_FETCH.has(sub)) return sub === 'ls-remote' ? [GH_READ] : [GH_READ, FS_WRITE];
  if (GIT_SEND.has(sub)) {
    // Deleting on GitHub: --delete, -d, a refspec with nothing before the colon, or a mirror/prune that removes
    // whatever isn't here.
    const deletes = rest.some(a => ['--delete', '-d', '--mirror', '--prune'].includes(a) || (!a.startsWith('-') && /^\+?:./.test(a)) || shortFlagWith(a, 'd'));
    return deletes ? [GH_WRITE, DELETE] : [GH_WRITE];
  }
  if ((sub === 'branch' || sub === 'tag') && rest.some(a => ['--delete', '-d', '-D'].includes(a) || shortFlagWith(a, 'dD'))) return [FS_WRITE, DELETE];
  if (has(GIT_READ_FORMS, sub)) {
    const forms = GIT_READ_FORMS[sub], first = rest.length ? rest[0] : '';
    if (forms.has(first) || (sub === 'branch' && rest.every(a => a.startsWith('-') && forms.has(a)))) return [FS_READ];
  }
  return [FS_WRITE];
}

// A GitHub API address that names a whole repository or a branch or tag: what DELETE on it removes.
const DELETES_REF_OR_REPO = /(^|[/\s])repos\/[^/\s]+\/[^/\s?#]+\/?((?=\n?$)|[?#]|\/git\/refs\/|\/branches\/|\/releases\/tags\/)/;

function ghApiMethod(args) {
  let method = null;
  args.forEach((a, i) => {
    if ((a === '-X' || a === '--method') && i + 1 < args.length) method = args[i + 1];
    else if (a.startsWith('--method=')) method = a.slice('--method='.length);
    else if (/^-X[A-Za-z]+(?=\n?$)/.test(a)) method = a.slice(2);
  });
  return (method || 'GET').toUpperCase();
}
// `gh api` reads unless it is given a method other than GET or a field to send.
const ghApiIsGet = args => ghApiMethod(args) === 'GET' && !args.some(a => /^(-f|-F|--field|--raw-field|--input)((?=\n?$)|=)/.test(a));

function ghNeeds(args) {
  const named = args.filter(a => !a.startsWith('-'));
  if (!named.length) return [GH_READ];
  const group = named[0];
  if (group === 'api') {
    if (ghApiMethod(args) === 'DELETE' && named.slice(1).some(a => DELETES_REF_OR_REPO.test(a))) return [GH_WRITE, DELETE];
    return ghApiIsGet(args) ? [GH_READ] : [GH_WRITE];
  }
  if (group === 'repo' && named[1] === 'delete') return [GH_WRITE, DELETE];
  if (!has(GH_READ_FORMS, group)) return [GH_WRITE];
  const forms = GH_READ_FORMS[group];
  if (forms === null) return [GH_READ];
  const action = named.length > 1 ? named[1] : '';
  // Fetching something through gh reads GitHub and changes files here.
  if (GH_FETCH.has(`${group} ${action}`)) return [GH_READ, FS_WRITE];
  return forms.includes(action) ? [GH_READ] : [GH_WRITE];
}

function segmentNeeds(list) {
  const needs = new Set();
  if (redirectsOutput(list)) needs.add(FS_WRITE);
  list = withoutRedirects(list);
  // Leading NAME=value assignments and wrappers such as sudo don't change what runs.
  while (list.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(list[0]) || WRAPPERS.has(list[0]))) list = list.slice(1);
  if (!list.length) return needs;
  const name = lastPart(list[0]), args = list.slice(1);
  const add = found => { for (const need of found) needs.add(need); };
  if (name === 'git') add(gitNeeds(args));
  else if (name === 'gh') add(ghNeeds(args));
  else if (name === 'find') needs.add(args.some(a => FIND_WRITES.has(a)) ? FS_WRITE : FS_READ);
  else if (name === 'sed') needs.add(args.some(a => a.startsWith('-i') || a === '--in-place' || (a.includes('w') && a.startsWith('-'))) ? FS_WRITE : FS_READ);
  else if (READ_ONLY.has(name)) needs.add(FS_READ);
  else {
    // Not known to only read (or known to run other things): able to change files, and GitHub if it names it.
    needs.add(FS_WRITE);
    // A GitHub address, or git or gh inside something this command will run.
    if (args.some(a => GITHUB_HOST.test(a) || /(^|[\s;&|(`'"])(gh|git)(\s|$)/.test(a))) {
      needs.add(GH_WRITE);
      // A DELETE sent straight to GitHub's API, or a git or gh delete inside something this runs.
      if (deletesInside(args)) needs.add(DELETE);
    }
  }
  return needs;
}

function deletesInside(args) {
  const text = args.join(' ');
  if (/(^|\s)(-X\s*|--request[=\s]|--method[=\s])['"]?DELETE\b/i.test(text) && DELETES_REF_OR_REPO.test(text.replaceAll('https://api.github.com/', ''))) return true;
  return args.some(arg => (segments(arg) || []).some(list => list.length && ['git', 'gh'].includes(lastPart(list[0])) && segmentNeeds(list).has(DELETE)));
}

// A delete written anywhere in a command this reader can't follow (inside $(...), backticks, an unclosed quote).
const LOOKS_LIKE_DELETE = /\bgh\s+repo\s+delete\b|\bgit\s+(?:\S+\s+)*?(?:push\b[^;&|]*?(?:\s--delete\b|\s-d\b|\s\+?:\S|\s--mirror\b|\s--prune\b)|(?:branch|tag)\b[^;&|]*?\s(?:-[a-zA-Z]*[dD][a-zA-Z]*|--delete)\b)|-X\s*['"]?DELETE\b|--method[=\s]['"]?DELETE\b/i;

/** The built-in entitlements a shell command needs, weightiest first. Never empty: running anything reads something. */
export function commandNeeds(command) {
  const needs = new Set();
  if (typeof command === 'string' && command.trim()) {
    const unread = () => {
      needs.add(FS_WRITE);
      if (GITHUB_HOST.test(command) || NAMES_GIT.test(command)) {
        needs.add(GH_WRITE);
        if (LOOKS_LIKE_DELETE.test(command)) needs.add(DELETE);
      }
    };
    if (OPAQUE.test(command)) unread();
    const parts = segments(command);
    if (!parts) unread();
    else for (const list of parts) for (const need of segmentNeeds(list)) needs.add(need);
  }
  // Write covers read, so a command that needs both is asked about once.
  if (needs.has(FS_WRITE)) needs.delete(FS_READ);
  if (needs.has(GH_WRITE)) needs.delete(GH_READ);
  if (!needs.size) needs.add(FS_READ);
  return ORDER.filter(need => needs.has(need));
}

// Where a command points, for per-project entitlements (docs/entitlements.md, "Per project"): the paths and the
// GitHub repositories it names. Servant uses them to see whether the call stays inside the project of the chat it
// came from. It is what can be read off the words: absolute paths, home paths, anything climbing with "..", the
// folder after cd or -C, and repositories named to gh or in a GitHub address. A command can reach places its words
// don't show (a variable, a script); that is the sandbox's to stop, not this list's.
const MAX_TARGETS = 20;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}(?=\n?$)/;
const REPO_IN_ADDRESS = /github\.com[:/]([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:[/?#\s"']|(?=\n?$))/g;
const REPO_IN_API = /(?:^|\/)repos\/([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100})(?:[/?#]|(?=\n?$))/g;
const pathLike = word => word.length > 0 && word.length <= 400 && !word.startsWith('-') && !word.includes('://')
  && (word.startsWith('/') || word.startsWith('~') || word === '..' || word.startsWith('../') || word.includes('/../') || word.endsWith('/..'));

/** { paths, repos }: what the command names, each list short and without repeats. */
export function targets(command, cwd = '') {
  command = typeof command === 'string' ? command : '';
  const paths = [], repos = [];
  const add = (found, value) => { if (typeof value === 'string' && value && !found.includes(value) && found.length < MAX_TARGETS) found.push(value.slice(0, 400)); };
  add(paths, cwd);
  // api.github.com/repos/<owner>/<name>/… is read by the API pattern below, not as a repository called "repos/<owner>".
  for (const match of command.matchAll(REPO_IN_ADDRESS)) if (!match[1].startsWith('repos/')) add(repos, match[1]);
  for (const list of segments(command) || []) {
    list.forEach((word, index) => {
      const previous = index ? list[index - 1] : '';
      // "cd app" and "git -C app" move the work even when the folder is written plainly.
      if (pathLike(word) || (['cd', 'pushd', '-C'].includes(previous) && !word.startsWith('-'))) add(paths, word);
      if (['--repo', '-R'].includes(previous) || (word.startsWith('--repo=') && word.length > 7)) {
        const name = word.startsWith('--repo=') ? word.slice(7) : word;
        if (REPO.test(name)) add(repos, name);
      }
      for (const match of word.matchAll(REPO_IN_API)) add(repos, match[1]);
    });
  }
  return { paths, repos };
}

/** One line for the person deciding: what the agent was about to do. Kept short; never sent in a push alert. */
export function describe(command, limit = 300) {
  const text = `Run: ${String(command ?? '').split(/\s+/).filter(Boolean).join(' ')}`;
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}
