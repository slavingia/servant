// What .github/workflows/mac-release.yml runs (README.md, "Publish a release"):
//   node release.mjs plan              is there a version to release? Says release=yes or no, and version=
//   node release.mjs check <bundle id>  are the files in dist/ whole, and what this version's updater needs?
//   node release.mjs publish           the GitHub release, with what installed apps update from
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
  return [...each('dmg'), ...each('zip'), ...each('zip.blockmap'), 'latest-mac.yml'];
}

const sha = (file, kind, as) => crypto.createHash(kind).update(fs.readFileSync(file)).digest(as);

/** Throws unless dist has every file, and latest-mac.yml names this version and these exact files. */
export function checkFiles(dist, version) {
  const files = filesOf(version), missing = files.filter(name => !fs.existsSync(path.join(dist, name)));
  if (missing.length) throw new Error(`missing from dist: ${missing.join(', ')}`);
  const yml = fs.readFileSync(path.join(dist, 'latest-mac.yml'), 'utf8');
  if (/^version: (.+)$/m.exec(yml)?.[1] !== version) throw new Error(`latest-mac.yml isn't for ${version}`);
  const listed = new Map([...yml.matchAll(/- url: (\S+)\n\s+sha512: (\S+)/g)].map(m => [m[1], m[2]]));
  for (const name of files.filter(name => /\.(zip|dmg)$/.test(name))) if (listed.get(name) !== sha(path.join(dist, name), 'sha512', 'base64')) throw new Error(`latest-mac.yml doesn't match ${name}`);
  fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), files.map(name => `${sha(path.join(dist, name), 'sha256', 'hex')}  ${name}\n`).join(''));
}

/** The text of the release. */
export const releaseText = (version, notes) => `${notes.trim()}

## Download

- **Apple silicon:** \`Servant-${version}-arm64.dmg\`
- **Intel:** \`Servant-${version}-x64.dmg\`

The other files are for installed apps, which update from them; \`SHA256SUMS.txt\` lists the checksums. It is a preview build, not signed or notarized by Apple: if macOS says the app cannot be opened, see [Apple's steps for opening it](https://support.apple.com/en-us/102445).

After installing, open your team's invite link, or choose **Paste an invite link** in the app.
`;

/** none, draft or out. */
const stateOf = (gh, repo, tag) => { const found = JSON.parse(gh(['release', 'list', '--repo', repo, '--limit', '100', '--json', 'tagName,isDraft'])).find(r => r.tagName === tag); return found ? (found.isDraft ? 'draft' : 'out') : 'none'; };

/** Everything goes up as a draft, and is shown at once. A release that is out is never changed; a draft is what an earlier try left. */
export function publish({ version, repo, commit, notes, dist, gh }) {
  const tag = `mac-v${version}`, state = stateOf(gh, repo, tag);
  if (state === 'out') return false;
  const text = path.join(dist, 'release.md'); fs.writeFileSync(text, releaseText(version, fs.readFileSync(notes, 'utf8')));
  if (state === 'draft') gh(['release', 'delete', tag, '--repo', repo, '--yes']);
  gh(['release', 'create', tag, '--repo', repo, '--draft', '--title', `Servant for Mac ${version}`, '--notes-file', text, '--target', commit, ...[...filesOf(version), 'SHA256SUMS.txt'].map(name => path.join(dist, name))]);
  gh(['release', 'edit', tag, '--repo', repo, '--draft=false', '--latest']);
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
  const dist = path.join(here, 'dist'), notes = path.join(here, '..', notesFile(version)), repo = process.env.GITHUB_REPOSITORY;
  const gh = args => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const what = process.argv[2];
    if (what === 'plan') {
      if (!releasable(version)) throw new Error(`${version} isn't a version the updater can sort. Use YYYY.M.PATCH`);
      const out = stateOf(gh, repo, `mac-v${version}`) === 'out';
      if (!out && !fs.existsSync(notes)) throw new Error(`write ${notesFile(version)} first: it is what people read about the release`);
      console.log(out ? `${version} is out already` : `${version} will be released`);
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `release=${out ? 'no' : 'yes'}\nversion=${version}\n`);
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
      checkFiles(dist, version);
      console.log(publish({ version, repo, commit: process.env.GITHUB_SHA, notes, dist, gh }) ? `Published ${version}` : `${version} was out already`);
    } else throw new Error('say plan, check or publish');
  } catch (error) { console.error(`::error::${error.message}`); process.exit(1); }
}
