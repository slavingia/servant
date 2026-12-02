// What each shell command needs, and where it points (agent-capabilities.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FS_READ as R, FS_WRITE as W, GH_READ as GR, GH_WRITE as GW, DELETE as D, commandNeeds, targets, describe } from './agent-capabilities.mjs';

const ORDER = [D, GW, W, GR, R];
const check = (expected, ...commands) => { for (const command of commands) assert.deepEqual(commandNeeds(command), ORDER.filter(need => expected.includes(need)), command); };
const named = command => { const found = targets(command); return [found.paths, found.repos]; };

test('commands that only read', () => {
  check([R], 'ls -la', 'cat README.md', 'grep -rn TODO src | head -20', 'wc -l *.md && pwd', 'cd app && ls', 'FOO=1 ls', 'cat a 2>/dev/null',
    "find . -name '*.ts' | sort", 'sed -n 1,20p file.txt', 'git status', 'git log --oneline -5', 'git diff HEAD~1', 'git -C app show HEAD',
    'git branch -a', 'git remote -v', 'git stash list', '/bin/ls', "echo 'a > b'", '');
});

test('commands that change files', () => {
  check([W], 'rm -rf build', 'touch x', 'mkdir out', 'mv a b', 'cp a b', 'echo hi > out.txt', 'cat a >> b', 'ls > listing.txt', "sed -i '' s/a/b/ f",
    "find . -name '*.tmp' -delete", 'find . -exec rm {} ;', 'git add -A', 'git commit -m x', 'git checkout -b new', 'git branch new', 'git stash',
    'git reset --hard', 'npm install', 'python3 script.py', 'make', "bash -c 'ls'", 'cat f | xargs rm', 'ls | tee out', 'unknowncommand --flag',
    'ls; rm x', 'ls && touch y', "awk '{print}' f", 'sudo rm x', '$(echo rm) x', 'echo `date`', 'eval ls', 'source env.sh', "cat 'unterminated");
});

test('reading GitHub', () => {
  check([GR], 'gh pr view 12', 'gh pr list --state open', 'gh issue list', 'gh repo view example-org/example-app', 'gh run list', 'gh api repos/example-org/example-app/pulls',
    'gh api -X GET repos/example-org/example-app', 'gh search issues bug', 'gh auth status', 'git ls-remote origin');
  check([GR, W], 'git fetch origin', 'git pull --rebase', 'git clone https://github.com/example-org/example-app', 'gh pr checkout 12');
  check([GR, R], 'gh pr view 12 && cat README.md');
});

test('changing GitHub', () => {
  check([GW], 'git push origin main', 'git push', 'gh pr create --fill', 'gh pr merge 12', 'gh issue create -t x', 'gh issue comment 3 -b hi', 'gh release create v1',
    'gh api -X POST repos/example-org/example-app/issues', 'gh api repos/example-org/example-app/issues -f title=x', 'gh api -XPATCH repos/x/y',
    'gh workflow run build.yml', 'gh unknown thing', 'gh secret set X');
  check([GW, W], 'git commit -am x && git push', 'curl -X POST https://api.github.com/repos/x/y/issues', "bash -c 'git push'", 'echo $(gh pr merge 1)');
  check([GW, R], 'git status; git push');
});

test('deleting a branch, a tag or a repository asks for delete beside the write', () => {
  check([GW, D], 'git push --delete origin feature', 'git push origin --delete feature', 'git push -d origin feature', 'git push origin :feature',
    'git push origin +:refs/heads/feature', 'git push --mirror backup', 'git push --prune origin', 'gh repo delete example-org/example-app --yes',
    'gh api -X DELETE repos/example-org/example-app', 'gh api --method DELETE repos/example-org/example-app/git/refs/heads/feature',
    'gh api -XDELETE repos/example-org/example-app/branches/feature', 'gh api --method=DELETE repos/x/y');
  check([W, D], 'git branch -D feature', 'git branch -d feature', 'git branch --delete feature', 'git tag -d v1', 'git branch -vD old');
  check([GW, W, D], "bash -c 'git push --delete origin x'", 'echo $(gh repo delete x --yes)', 'curl -X DELETE https://api.github.com/repos/example-org/example-app');
  check([GW, D, R], 'git status && git push origin :old');
  // Ordinary pushes and branch work, and deleting something smaller than a branch, do not.
  check([GW], 'git push origin main', 'git push -u origin feature', 'git push --force-with-lease origin feature', 'gh pr close 3 --delete-branch=false',
    'gh api -X DELETE repos/example-org/example-app/issues/comments/9', 'gh api -X DELETE repos/example-org/example-app/labels/bug');
  check([W], 'git branch new', 'git branch -m old new', 'git tag v2', 'git checkout -b feature');
  assert.equal(commandNeeds('git status && git push origin :old && touch x')[0], D, 'the delete is asked about first');
});

test('a wrong guess asks for more, never less', () => {
  // Anything this reader cannot follow is able to change files.
  for (const command of ['x=$(cat f); echo $x', 'ls <(cat f)', '. ./env', 'python3 -c \'open("f","w")\'', 'node -e 1', 'curl https://example.gov -o f', 'open file.pdf', 'docker run x', 'ssh host ls',
    'ls\nrm x', 'echo hi \\', 'cat "unclosed']) assert.ok(commandNeeds(command).includes(W), command);
  // A read-only name with an output redirection still writes.
  assert.ok(commandNeeds('git log > log.txt').includes(W));
  assert.ok(commandNeeds('gh pr view 1 > pr.txt').includes(W));
  // Quotes and backslashes are read as the shell reads them, so a separator inside them does not hide a command after it.
  check([R], "echo 'a; rm b'", 'echo "a && rm b"', 'echo a\\;b');
  check([W], "echo 'a'; rm b", 'echo "a" && rm b', 'ls \n rm b', 'ls|&tee out');
  check([GW, W], 'echo "$(git push)"');
});

test('a command that is missing only reads, and one that is not text is treated the same', () => {
  check([R], '', '   ');
  assert.deepEqual(commandNeeds(null), [R]);
  assert.deepEqual(commandNeeds(undefined), [R]);
});

test('a command names the places its words show', () => {
  assert.deepEqual(named('ls -la'), [[], []]);
  assert.deepEqual(named('cat ../other/secret.txt && cd /Users/you/elsewhere'), [['../other/secret.txt', '/Users/you/elsewhere'], []]);
  assert.deepEqual(named('git -C ../servant status'), [['../servant'], []]);
  assert.deepEqual(named('cd app && ls ~/Desktop'), [['app', '~/Desktop'], []]);
  assert.deepEqual(named('cp src/a.ts src/../../outside/a.ts'), [['src/../../outside/a.ts'], []]);
  assert.deepEqual(named('grep -rn TODO src'), [[], []], 'a plain relative path stays where the command runs');
  assert.deepEqual(named('curl https://example.gov/x/../y'), [[], []], 'a web address is not a path');
  assert.deepEqual(targets('ls', '/tmp/elsewhere').paths, ['/tmp/elsewhere'], 'the folder the command runs in is named first');
  assert.deepEqual(targets('cat ../notes.md', '/tmp/elsewhere').paths, ['/tmp/elsewhere', '../notes.md']);
});

test('a command names the repositories it addresses', () => {
  for (const command of ['gh pr list --repo example-org/other', 'gh pr view 3 -R example-org/other', 'gh pr list --repo=example-org/other', 'gh api repos/example-org/other/issues',
    'git clone https://github.com/example-org/other.git', 'git push git@github.com:example-org/other.git main', 'curl https://api.github.com/repos/example-org/other/pulls']) {
    assert.deepEqual(named(command)[1], ['example-org/other'], command);
  }
  assert.deepEqual(named('gh pr list')[1], [], 'no repository named: the one the folder belongs to');
  assert.deepEqual(named('gh pr list -R not-a-repo')[1], []);
});

test('the lists are short and never fail', () => {
  const many = Array.from({ length: 60 }, (_, i) => `/tmp/f${i}`).join(' ');
  assert.equal(named(`cat ${many}`)[0].length, 20);
  assert.deepEqual(named("cat 'unterminated /etc/hosts"), [[], []], "a command that can't be read names nothing here; it is already asked about as a write");
  assert.deepEqual(targets(null), { paths: [], repos: [] });
  assert.deepEqual(targets('ls', null), { paths: [], repos: [] });
});

test('the line for the manager is short', () => {
  assert.equal(describe('git   push\n origin main'), 'Run: git push origin main');
  assert.equal(describe(null), 'Run: ');
  assert.equal(describe(`echo ${'x'.repeat(999)}`).length, 300);
  assert.equal(describe(`echo ${'x'.repeat(999)}`, 80).length, 80);
});
