// What .github/workflows/mac-release.yml runs (README.md, "Publish a release"):
//   node release.mjs plan              is there a version to release? Says release=yes or no, and version=
//   node release.mjs check <bundle id>  are the files in dist/ whole, and what this version's updater needs?
//   node release.mjs publish           both GitHub releases, the one installed apps read last
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Dates, as the updater sorts them: 2027.1.0. */
export const releasable = version => /^20\d\d\.([1-9]|1[0-2])\.(0|[1-9]\d*)$/.test(version);
export const notesFile = version => `docs/release-mac-${version}.md`;

/** The files of a release: what people download, and what installed apps update from. */
export function filesOf(version) {
  const each = ext => ['arm64', 'x64'].map(arch => `Servant-${version}-${arch}.${ext}`);
  return { dmgs: each('dmg'), feed: [...each('dmg'), ...each('zip'), ...each('zip.blockmap'), 'latest-mac.yml'] };
}

const sha = (file, kind, as) => crypto.createHash(kind).update(fs.readFileSync(file)).digest(as);

/** Throws unless dist has every file, and latest-mac.yml names this version and these exact files. */
export function checkFiles(dist, version) {
  const { dmgs, feed } = filesOf(version), missing = feed.filter(name => !fs.existsSync(path.join(dist, name)));
  if (missing.length) throw new Error(`missing from dist: ${missing.join(', ')}`);
  const yml = fs.readFileSync(path.join(dist, 'latest-mac.yml'), 'utf8');
  if (/^version: (.+)$/m.exec(yml)?.[1] !== version) throw new Error(`latest-mac.yml isn't for ${version}`);
  const listed = new Map([...yml.matchAll(/- url: (\S+)\n\s+sha512: (\S+)/g)].map(m => [m[1], m[2]]));
  for (const name of feed.filter(name => /\.(zip|dmg)$/.test(name))) if (listed.get(name) !== sha(path.join(dist, name), 'sha512', 'base64')) throw new Error(`latest-mac.yml doesn't match ${name}`);
  const sums = names => names.map(name => `${sha(path.join(dist, name), 'sha256', 'hex')}  ${name}\n`).join('');
  fs.writeFileSync(path.join(dist, 'SHA256SUMS'), sums(feed.filter(name => /\.(zip|dmg)$/.test(name))));
  fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), sums(dmgs));
}

/** The text of the release people download from. */
export const downloadText = (version, notes, feed) => `${notes.trim()}

## Download

- **Apple silicon:** \`Servant-${version}-arm64.dmg\`
- **Intel:** \`Servant-${version}-x64.dmg\`

These are the same files as [${feed} v${version}-preview.1](https://github.com/${feed}/releases/tag/v${version}-preview.1); \`SHA256SUMS.txt\` lists their checksums. It is a preview build, not signed or notarized by Apple: if macOS says the app cannot be opened, see [Apple's steps for opening it](https://support.apple.com/en-us/102445).

After installing, open your team's invite link, or choose **Paste an invite link** in the app.
`;

/** Drafts both, then shows the download, then the feed: an app is never told of a version nobody can download. */
export function publish({ version, repo, feed, commit, notes, dist, gh }) {
  const files = filesOf(version), at = names => names.map(name => path.join(dist, name));
  const one = (where, tag, token) => {
    const found = JSON.parse(gh(['release', 'list', '--repo', where, '--limit', '100', '--json', 'tagName,isDraft'], token)).find(r => r.tagName === tag);
    return found ? (found.isDraft ? 'draft' : 'out') : 'none';
  };
  const text = path.join(dist, 'download.md'); fs.writeFileSync(text, downloadText(version, fs.readFileSync(notes, 'utf8'), feed));
  const releases = [
    { where: repo, tag: `mac-v${version}`, token: 'GH_TOKEN', args: ['--title', `Servant for Mac ${version}`, '--notes-file', text, '--target', commit, ...at([...files.dmgs, 'SHA256SUMS.txt'])], show: ['--latest'] },
    { where: feed, tag: `v${version}-preview.1`, token: 'FEED_TOKEN', args: ['--title', `Servant for Mac ${version} preview`, '--notes-file', notes, '--prerelease', ...at([...files.feed, 'SHA256SUMS'])], show: [] },
  ].map(r => ({ ...r, state: one(r.where, r.tag, r.token) }));
  // A published release is never changed. A draft is what an earlier try left.
  const todo = releases.filter(r => r.state !== 'out');
  for (const r of todo) { if (r.state === 'draft') gh(['release', 'delete', r.tag, '--repo', r.where, '--yes'], r.token); gh(['release', 'create', r.tag, '--repo', r.where, '--draft', ...r.args], r.token); }
  for (const r of todo) gh(['release', 'edit', r.tag, '--repo', r.where, '--draft=false', ...r.show], r.token);
  return todo.map(r => `${r.where} ${r.tag}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version, build } = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')), feed = `${build.publish[0].owner}/${build.publish[0].repo}`;
  const dist = path.join(here, 'dist'), notes = path.join(here, '..', notesFile(version)), repo = process.env.GITHUB_REPOSITORY;
  const gh = (args, token = 'GH_TOKEN') => execFileSync('gh', args, { encoding: 'utf8', env: { ...process.env, GH_TOKEN: process.env[token] }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const what = process.argv[2];
    if (what === 'plan') {
      if (!releasable(version)) throw new Error(`${version} isn't a version the updater can sort. Use YYYY.M.PATCH`);
      const out = JSON.parse(gh(['release', 'list', '--repo', repo, '--limit', '100', '--json', 'tagName,isDraft'])).some(r => r.tagName === `mac-v${version}` && !r.isDraft);
      const inFeed = out && JSON.parse(gh(['release', 'list', '--repo', feed, '--limit', '100', '--json', 'tagName,isDraft'])).some(r => r.tagName === `v${version}-preview.1` && !r.isDraft);
      if (!inFeed && !fs.existsSync(notes)) throw new Error(`write ${notesFile(version)} first: it is what people read about the release`);
      console.log(inFeed ? `${version} is out already` : `${version} will be released`);
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `release=${inFeed ? 'no' : 'yes'}\nversion=${version}\n`);
    } else if (what === 'check') {
      checkFiles(dist, version);
      for (const folder of ['mac', 'mac-arm64']) {
        const bundle = path.join(dist, folder, 'Servant.app'), read = key => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print ${key}`, path.join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
        if (read('CFBundleIdentifier') !== `${process.argv[3]}.desktop`) throw new Error(`${folder}: the bundle id changed, so installed apps would not see this as an update`);
        if (read('CFBundleShortVersionString') !== version) throw new Error(`${folder}: the app says another version`);
        execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
      }
      console.log(`${version} is whole`);
    } else if (what === 'publish') {
      if (!process.env.FEED_TOKEN) throw new Error(`add the SERVANT_DESKTOP_RELEASES_TOKEN secret: a token that may write to ${feed} (desktop/README.md)`);
      checkFiles(dist, version);
      console.log(`Published: ${publish({ version, repo, feed, commit: process.env.GITHUB_SHA, notes, dist, gh }).join(', ') || 'nothing, both were out'}`);
    } else throw new Error('say plan, check or publish');
  } catch (error) { console.error(`::error::${error.message}`); process.exit(1); }
}
