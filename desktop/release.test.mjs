import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DOWNLOAD_PAGE } from './policy.mjs';
import { checkFiles, filesOf, notesFile, publish, releasable } from './release.mjs';

const read = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
function made(t, version = '2027.1.0') {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'release-')); t.after(() => fs.rmSync(dist, { recursive: true }));
  for (const name of filesOf(version)) fs.writeFileSync(path.join(dist, name), name);
  const line = name => `  - url: ${name}\n    sha512: ${crypto.createHash('sha512').update(name).digest('base64')}\n    size: 1\n`;
  fs.writeFileSync(path.join(dist, 'latest-mac.yml'), `version: ${version}\nfiles:\n${filesOf(version).filter(n => /(zip|dmg)$/.test(n)).map(line).join('')}path: x\n`);
  return dist;
}

test('a version is a date the updater can sort, and the one in package.json has its notes', () => {
  for (const good of ['2027.1.0', '2027.12.31']) assert.ok(releasable(good), good);
  for (const bad of ['1.0.9', '2027.01.0', '2027.13.0', '2027.1', '2027.1.0-beta', '2027.1.00']) assert.ok(!releasable(bad), bad);
  const { version } = JSON.parse(read('package.json')); assert.ok(releasable(version)); assert.ok(read(`../${notesFile(version)}`).length > 100);
});

test('files are published only when all are there and the update list matches them', t => {
  const dist = made(t); checkFiles(dist, '2027.1.0');
  assert.match(fs.readFileSync(path.join(dist, 'SHA256SUMS.txt'), 'utf8'), /^([0-9a-f]{64}  \S+\n){7}$/);
  assert.throws(() => checkFiles(dist, '2027.1.1'), /missing/);
  fs.writeFileSync(path.join(dist, 'Servant-2027.1.0-x64.zip'), 'changed'); assert.throws(() => checkFiles(dist, '2027.1.0'), /doesn't match Servant-2027\.1\.0-x64\.zip/);
  fs.rmSync(path.join(dist, 'Servant-2027.1.0-x64.zip')); assert.throws(() => checkFiles(dist, '2027.1.0'), /missing from dist: Servant-2027\.1\.0-x64\.zip/);
});

test('everything is there when a release is shown, and one that is out is left alone', t => {
  const dist = made(t), notes = path.join(dist, 'notes.md'); fs.writeFileSync(notes, '# Notes\n\nWhat changed.\n'); checkFiles(dist, '2027.1.0');
  const tag = 'mac-v2027.1.0', run = list => { const calls = []; const did = publish({ version: '2027.1.0', repo: 'example-org/servant', commit: 'a'.repeat(40), notes, dist,
    gh: args => { if (args[1] === 'list') return JSON.stringify(list); const files = args.filter(a => a.startsWith(dist)); for (const a of files) assert.ok(fs.existsSync(a), a); calls.push(`${args[1]} ${args[2]}${files.length ? ` ${files.length}` : ''}`); return ''; } }); return { calls, did }; };
  // Seven files for people and installed apps, the checksums and the text.
  assert.deepEqual(run([]), { calls: [`create ${tag} 9`, `edit ${tag}`], did: true });
  assert.deepEqual(run([{ tagName: tag, isDraft: true }]).calls, [`delete ${tag}`, `create ${tag} 9`, `edit ${tag}`]);
  assert.deepEqual(run([{ tagName: tag, isDraft: false }]), { calls: [], did: false });
  const text = fs.readFileSync(path.join(dist, 'release.md'), 'utf8'); assert.match(text, /^# Notes\n\nWhat changed\.\n\n## Download/); assert.match(text, /not signed or notarized/);
});

test('nothing that says where to download needs a hand edit at a release', () => {
  assert.equal(DOWNLOAD_PAGE, 'https://github.com/slavingia/servant/releases/latest');
  const page = read('downloads/index.html'); assert.doesNotMatch(page, /releases\/download\/|Version \d|SHA256SUMS"/); assert.match(page, /href="https:\/\/github\.com\/slavingia\/servant\/releases\/latest"/);
  const workflow = read('../.github/workflows/mac-release.yml'); assert.match(workflow, /if: vars\.SERVANT_BUNDLE_ID != ''/); assert.match(workflow, /paths: \['desktop\/package\.json'/);
});
