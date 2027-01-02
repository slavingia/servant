# Servant for Mac

The Mac app packages the Expo web application with Electron. It bundles the app
locally, opens external web links in the default browser, and saves its account
using macOS Keychain-backed encryption. It does not run the Servant server or
the agent on a teammate’s computer.

Electron 45.2.1 requires **macOS 13 Ventura or later**. Release packages are built
separately for Apple silicon (`arm64`) and Intel (`x64`).

## Build

Use Node 22.13 or later and the checked-in lockfiles. From the repository root:

```sh
npm ci --prefix app
npm ci --prefix desktop
npm test --prefix desktop
npm run typecheck --prefix app
npm run lint --prefix app
SERVANT_DESKTOP_WORKSPACE=/absolute/path/workspace-public.json npm run dist --prefix desktop
```

The public workspace file contains only these fields:

```json
{
  "server": "https://your-servant-server.example",
  "serverKey": "<trusted compressed P-256 public key: 66 lowercase hex characters>",
  "discovery": "https://your-trusted-discovery.example/workspace.json"
}
```

`discovery` is optional. Obtain the public key through a trusted operator channel;
do not trust a key supplied by an unverified relay or discovery document. The
build validates HTTPS addresses and projects only the allowed public fields into
the bundled `workspace.json`. Without a workspace file, the app supports existing
invite-link sign-in. Never use a server data directory, private transport key,
device token, account export, or credential file as the workspace configuration.
The Mac app's bundle id is `<id>.desktop`, where `<id>` is `SERVANT_BUNDLE_ID` (default
`com.example.servant`, the same setting the phone app uses); `pack`, `dist` and `dist:preview`
pass it to electron-builder. Keep it the same from release to release so updates install.

`web/` and `workspace.json` are generated and ignored by Git.

`npm run pack --prefix desktop` creates an unpacked app for inspection.
`npm run dist --prefix desktop` exports the web app and creates DMG and ZIP files
in `desktop/dist/`. Packaged apps must use production HTTPS configuration; local
test configuration is for development only.

## Set up and sign in with no phone

The Mac app does not need the phone app, a QR code or a terminal. On first open with no account and no server on the Mac, it shows **Set up Servant for your team**:

1. **Name your team** and your name.
2. **Connect Claude**: two ways. **Through Google Cloud**: if this Mac is signed in to Google Cloud (application-default credentials), Servant finds the project (from Claude Code's settings, then gcloud's active project, then the credentials' quota project) and Agent uses that sign-in through Vertex AI. If it isn't signed in but `gcloud` is installed, **Sign in with Google** runs `gcloud auth application-default login` in the browser. The check is a free count-tokens call; Agent's `config.json` gets `provider: vertex`, the project, and the region. **With an Anthropic API key**: checked with a free call to Anthropic, saved only in `agent.env` on the Mac (mode 0600). Or choose **Set up Agent later**. Either way, Agent (mote) is installed for you: nothing to run in Terminal.
3. **Let your team reach this Mac**: **From anywhere** starts a Cloudflare quick tunnel; **Only this Mac for now** keeps links on `127.0.0.1`.
4. The app downloads pinned, checksum-verified copies of uv, mote and cloudflared, then runs `deploy/mac/install.sh` from inside the app with the app's own Node. The result is the same launch agents, `servant` command and data folder (`~/.local/share/servant`) as a terminal install. Each step is saved, so **Try again** picks up where it stopped.
5. **Invite your team**: copy or share the team link, make a link for one person, watch who joins, then open the app signed in as owner.

Later, **Servant → Invite People…** opens the invite screen again. Quick tunnel addresses change when the tunnel restarts; with the GitHub CLI signed in, the address is also published to a gist so the apps can find the new one, and without it people need a new link after a restart.

To test setup without touching a real install, run the app unpackaged with `SERVANT_DESKTOP_TEST_PROFILE=<dir> SERVANT_SETUP_RUNTIME=<dir> SERVANT_SETUP_PORT=<port>` (launchd label `com.example.servant.setup-test`).

From a terminal instead, on the Mac that will host the server, from a Servant checkout:

```sh
deploy/mac/install.sh            # add --tunnel so phones and other computers can reach it
```

It installs the server as launch agents, adds a `servant` command, and prints a one-time `servant://pair` link for the owner. If `/Applications/Servant.app` is installed it opens the link and signs in. Otherwise, open the app, choose **Paste an invite link** and paste it.

Later, on the same Mac: `servant invite --owner` (a new device for you), `servant invite` (team link), `servant invite --name "Ann"` (one person). Without a public address, links point at `127.0.0.1` and work only on that Mac. Running the installer again deploys newer code and keeps the data.

To join a server run by someone else, ask the admin for an invite link and paste it into the Mac app. `servant://` links opened from Terminal, Mail or a browser also open the Mac app.

## QR sign-in

The Mac displays a short-lived QR request. A signed-in phone scans it through
**Settings → Link a computer**, shows the verification number, and asks the user to
approve. Approval adds a new device to the phone’s existing user; it does not
create a duplicate account or copy the phone’s device token.

Each person can have any number of devices. Pair another computer using the
signed-in phone, or issue an existing-user invite for another phone. Each device
has its own credential; signing out or revoking one leaves the others signed in.
Presence combines active sessions.

Starting with Mac 1.0.1 and phone build 27, the owner sees **Mobile**, **Computer**,
or **Browser** beside messages with a known sending-device category. The server
records the authenticated session's category when the message is sent and omits
it from member responses. These are client categories, not hardware attestation;
older messages and unrecognized sessions remain unlabeled. This preview applies
only to chats the owner can already access.

The QR contains an approval handle, not the desktop’s polling secret or an account
token. Requests use the pinned encrypted transport. The phone verifies the server
identity before approving, and the desktop’s separate secret is required to claim
the new device credential. Expired and already-used requests cannot be reused.
Treat QR codes and verification numbers as transient sign-in material and do not
publish QA screenshots containing them.

This flow needs a server release containing desktop pairing and a phone build
containing the approval screen (**build 25 or later** for the initial rollout).
Existing build 24 phones do not gain the screen automatically. Publish the phone
update through the established TestFlight, Firebase, and Google Play testing
channels. 
## Isolated QA

Follow the repository’s isolated-test instructions. Start a dedicated test
instance using `node scripts/test-instance.mjs start` where that runner is
available; never pair test devices or create test accounts in the main instance.
Keep the test server, public key, profile, and runtime separate from production.
For an unpackaged Electron run, set both a test workspace and a separate profile:

```sh
SERVANT_DESKTOP_TEST=1 \
SERVANT_DESKTOP_WORKSPACE=/absolute/path/test-workspace-public.json \
  npm run prepare:web --prefix desktop
SERVANT_DESKTOP_TEST_PROFILE=/absolute/path/isolated-desktop-profile \
  npm start --prefix desktop
```

The test workspace may use loopback HTTP. Rebuild with the production public
workspace configuration before packaging or distributing. Verify approval,
rejection, expiry, repeat redemption, restart persistence, and the existing
account’s chats using isolated fixtures.

After exporting the web bundle, `npm run test:smoke --prefix desktop` performs
an isolated end-to-end test using fresh temporary server data and desktop profiles.
It decodes the displayed QR image with macOS Vision, approves it in a second
profile, writes in a chat, restarts the Mac app, and checks sign-out.
It needs macOS and Xcode command-line tools. It does not exercise a physical
phone camera or native deep-link delivery.

## Signing and notarization

Distribution outside the Mac App Store needs a **Developer ID Application**
identity and Apple notarization for the normal Gatekeeper installation flow.
Apple Development and Apple Distribution identities are not substitutes.
The download page currently labels the release as an unsigned, unnotarized
preview; change that notice only after verifying the final release artifacts.

For an explicitly labeled preview, `npm run dist:preview` uses ad-hoc signatures
and the separate preview entitlements required to load Electron without a
Developer ID team. This is not a notarized distribution build; Gatekeeper may
block it. Keep the preview notice visible and use the normal `dist` command
with Developer ID signing for the finished release.

Electron Builder can use an installed Developer ID identity through
`CSC_NAME`, or a protected certificate export through `CSC_LINK` and
`CSC_KEY_PASSWORD`. Keep certificate exports, private keys, and passwords outside
the repository. Never put them in the workspace JSON, web assets, release notes,
or download directory. Hardened runtime and the checked-in entitlements are
enabled in the Mac build configuration.

Apple notarization credentials may be supplied through Electron Builder’s
supported `APPLE_API_KEY`, `APPLE_API_KEY_ID`, and `APPLE_API_ISSUER` environment
variables, or a preconfigured notarytool Keychain profile. A separate notarization
step is also supported after packaging:

```sh
xcrun notarytool submit desktop/dist/Servant-1.0.0-arm64.dmg \
  --keychain-profile servant-notary --output-format json
xcrun notarytool info <submission-id> --keychain-profile servant-notary
```

Wait for Apple’s `Accepted` result, then staple and validate each architecture’s
DMG. Check the contained app’s signature and Gatekeeper assessment as well:

```sh
xcrun stapler staple desktop/dist/Servant-1.0.0-arm64.dmg
xcrun stapler validate desktop/dist/Servant-1.0.0-arm64.dmg
codesign --verify --deep --strict --verbose=2 /path/to/Servant.app
spctl --assess --type execute --verbose=2 /path/to/Servant.app
```

Repeat for Intel. Checksums must be calculated after all signing and stapling.
Do not describe an artifact as signed, notarized, or accepted unless the relevant
checks pass on the exact artifact being published.

## Publish a release

1. Write `docs/release-mac-<version>.md`. People read it on the release page.
2. Change `version` in `desktop/package.json` and in `package-lock.json` (`npm version 2027.1.1 --no-git-tag-version` in `desktop/` does both).
3. Merge to `main`.

[mac-release.yml](../.github/workflows/mac-release.yml) does the rest: it runs the tests, builds for Apple silicon and Intel on a GitHub Mac, checks the files ([release.mjs](release.mjs)) and publishes `mac-v<version>` here. It is a full release, so <https://github.com/slavingia/servant/releases/latest> is always the newest Mac app. The join page, the main README and the app's own **Download** button go there.

Installed apps look for updates in [servant-desktop-releases](https://github.com/slavingia/servant-desktop-releases). A workflow there looks here every half hour, checks a new release against its checksums and copies it as `v<version>-preview.1`, so no token for that repository is kept here. To copy one at once: `gh workflow run copy.yml -R slavingia/servant-desktop-releases`. GitHub turns off a timed workflow after 60 days with no change in its repository; turn it on again from that repository's Actions page.

If a step fails, run **Mac release** again from the Actions page: it replaces drafts and never changes a release that is out.

### Set it up once

The workflow does nothing until the repository has the first of these variables:

| In the repository's settings | What it is |
| --- | --- |
| `SERVANT_BUNDLE_ID` | The same id as the last release, or installed apps won't take the update. The build is refused if the app's id is different |
| `SERVANT_DESKTOP_WORKSPACE`, optional | The workspace JSON described above, for an app made for one team. Without it, the app starts with setting up a server or pasting an invite link |

It builds the ad-hoc signed preview. Signed and notarized builds are still made by hand, as above.

### The older download page

Copies of the app up to 1.0.8 open <https://servant-mac.web.app>, which Firebase serves from `downloads/index.html`. It now sends people to the newest release on GitHub, so it needs no change at a release. To publish a change to the page itself:

```sh
mkdir -p desktop/dist/downloads && cp desktop/downloads/index.html desktop/dist/downloads/
cd desktop
env -u GOOGLE_CLOUD_QUOTA_PROJECT -u GOOGLE_CLOUD_PROJECT \
  -u CLOUDSDK_CORE_PROJECT -u GOOGLE_APPLICATION_CREDENTIALS \
  firebase deploy --only hosting --project "${SERVANT_FIREBASE_PROJECT:?set SERVANT_FIREBASE_PROJECT to your Firebase project id}" --config firebase.json
```

## Updates

The app checks [the release repository](https://github.com/slavingia/servant-desktop-releases)
10 seconds after launch, every 6 hours, and from **Servant → Check for Updates…**.
It reads `latest-mac.yml` from the newest release, including pre-releases, so every
release must upload `latest-mac.yml` and both ZIPs (with their blockmaps) alongside
the DMGs. Bump `version` in `desktop/package.json` for each release; the updater
compares it with the version in `latest-mac.yml`.

Versions are dates: `YYYY.M.PATCH`, such as `2027.1.0`. The month has no leading zero,
because the updater refuses one. `PATCH` starts at 0 each month. Never go back to a number
like `1.0.9`: it sorts below `2027.1.0`, so installed apps would ignore it. The number no
longer shows a breaking change, so put one at the top of the release notes.

- **Developer ID signed builds** download the update in the background, then offer
  **Restart Now** or install the next time Servant quits.
- **Ad-hoc preview builds** can't install in place: Squirrel.Mac only accepts an
  update carrying the running app's Developer ID signature. They show the new
  version and open the download page instead.

Builds released before 1.0.2 have no updater; those users install one release
manually through **Help → Download the latest Servant**.
The download page carries a notice telling 1.0.0 and 1.0.1 users to do this.

Silent installs need a **Developer ID Application** certificate (see Signing and
notarization). The first signed build still reaches preview users through the
download prompt, because their ad-hoc copies can't verify it; after that, updates
install in the background.
