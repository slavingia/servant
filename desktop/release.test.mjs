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
  for (const name of filesOf(version).feed) fs.writeFileSync(path.join(dist, name), name);
  const line = name => `  - url: ${name}\n    sha512: ${crypto.createHash('sha512').update(name).digest('base64')}\n    size: 1\n`;
  fs.writeFileSync(path.join(dist, 'latest-mac.yml'), `version: ${version}\nfiles:\n${filesOf(version).feed.filter(n => /(zip|dmg)$/.test(n)).map(line).join('')}path: x\n`);
  return dist;
}

test('a version is a date the updater can sort, and the one in package.json has its notes', () => {
  for (const good of ['2027.1.0', '2027.12.31']) assert.ok(releasable(good), good);
  for (const bad of ['1.0.9', '2027.01.0', '2027.13.0', '2027.1', '2027.1.0-beta', '2027.1.00']) assert.ok(!releasable(bad), bad);
  const { version } = JSON.parse(read('package.json')); assert.ok(releasable(version)); assert.ok(read(`../${notesFile(version)}`).length > 100);
});

test('files are published only when all are there and the update list matches them', t => {
  const dist = made(t); checkFiles(dist, '2027.1.0');
  assert.equal(fs.readFileSync(path.join(dist, 'SHA256SUMS'), 'utf8').trim().split('\n').length, 4);
  assert.match(fs.readFileSync(path.join(dist, 'SHA256SUMS.txt'), 'utf8'), /^[0-9a-f]{64}  Servant-2027\.1\.0-arm64\.dmg\n[0-9a-f]{64}  Servant-2027\.1\.0-x64\.dmg\n$/);
  assert.throws(() => checkFiles(dist, '2027.1.1'), /missing/);
  fs.writeFileSync(path.join(dist, 'Servant-2027.1.0-x64.zip'), 'changed'); assert.throws(() => checkFiles(dist, '2027.1.0'), /doesn't match Servant-2027\.1\.0-x64\.zip/);
  fs.rmSync(path.join(dist, 'Servant-2027.1.0-x64.zip')); assert.throws(() => checkFiles(dist, '2027.1.0'), /missing from dist: Servant-2027\.1\.0-x64\.zip/);
});

test('the download is out before installed apps hear of it, and a release that is out is left alone', t => {
  const dist = made(t), notes = path.join(dist, 'notes.md'); fs.writeFileSync(notes, '# Notes\n\nWhat changed.\n'); checkFiles(dist, '2027.1.0');
  const run = state => { const calls = []; const did = publish({ version: '2027.1.0', repo: 'example-org/servant', feed: 'example-org/releases', commit: 'a'.repeat(40), notes, dist,
    gh: (args, token) => { if (args[1] === 'list') return JSON.stringify(state[args[3]] || []); for (const a of args) if (a.startsWith(dist)) assert.ok(fs.existsSync(a), a); calls.push(`${args[1]} ${args[2]} ${token}`); return ''; } }); return { calls, did }; };
  const main = 'mac-v2027.1.0', feed = 'v2027.1.0-preview.1';
  assert.deepEqual(run({}).calls, [`create ${main} GH_TOKEN`, `create ${feed} FEED_TOKEN`, `edit ${main} GH_TOKEN`, `edit ${feed} FEED_TOKEN`]);
  // The first try stopped between the two.
  assert.deepEqual(run({ 'example-org/servant': [{ tagName: main, isDraft: false }], 'example-org/releases': [{ tagName: feed, isDraft: true }] }).calls, [`delete ${feed} FEED_TOKEN`, `create ${feed} FEED_TOKEN`, `edit ${feed} FEED_TOKEN`]);
  assert.deepEqual(run({ 'example-org/servant': [{ tagName: main, isDraft: false }], 'example-org/releases': [{ tagName: feed, isDraft: false }] }), { calls: [], did: [] });
  const text = fs.readFileSync(path.join(dist, 'download.md'), 'utf8'); assert.match(text, /^# Notes\n\nWhat changed\.\n\n## Download/); assert.match(text, /not signed or notarized/);
});

test('nothing that says where to download needs a hand edit at a release', () => {
  assert.equal(DOWNLOAD_PAGE, 'https://github.com/slavingia/servant/releases/latest');
  const page = read('downloads/index.html'); assert.doesNotMatch(page, /releases\/download\/|Version \d|SHA256SUMS"/); assert.match(page, /href="https:\/\/github\.com\/slavingia\/servant\/releases\/latest"/);
  const workflow = read('../.github/workflows/mac-release.yml'); assert.match(workflow, /if: vars\.SERVANT_BUNDLE_ID != ''/); assert.match(workflow, /paths: \['desktop\/package\.json'/);
});
