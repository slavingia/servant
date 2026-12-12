# How to set up a server, start to finish

This page is the whole path on one page: a Servant server on a Mac, at your own web address, with Agent and one project, ending in a link you send your team. It is written from a real setup on December 12, 2026, done by a coding agent (Claude Code) from five prompts. The prompts are below exactly as typed, then every step that came out of them, then what went wrong and what is still a person's job.

If you are a coding agent asked to set a server up: read this page and nothing else first. It replaces reading the deployment, agent, projects and relay guides for the common case.

## The prompts

Typed to Claude Code on the Mac that runs the server, in this order. The first made the repository that became the project; the second is the setup; the last three arrived while it ran.

1. Before the setup, to put the project's code on GitHub:

   ```text
   /Users/sahil/Downloads/gsa.zip push to slavingia/gsa on github and turn on github pages thanks
   ```

2. The setup:

   ```text
   setup slavingia/servant for gsa on this machine at gsa.sahillavingia.com with mote harness and slavingia/gsa repo as the only project for now "Login app" and give me url to invite my team!!!
   ```

3. While it ran:

   ```text
   as you set it up track literally my exact prompts and save this on a pr on servant somewhere like /how to setup or something to make it really easy to setup and show ppl literally how i did the gsa instance
   ```

4. ```text
   also make it easier to download the mac app for example from github itself as servant.com may be blocked on the network
   ```

5. ```text
   and make prs to make servant onboarding easier/faster/less issues next time and cheaper ai token wise too
   ```

A prompt of your own needs the same five facts as the second one: which computer, which web address, which agent, which repository, and what the project is called.

## What you end with

| Piece | Where it runs | What it is |
| --- | --- | --- |
| Server | The Mac, as three launchd services | `deploy/mac/install.sh` with its own folder, port and label |
| Agent | The Mac, one process for each reply | mote, in a home inside the server's data folder |
| Project | `projects.json` in the data folder | One project that names the GitHub repository and its checkout on the Mac |
| Tunnel | The Mac, as a fourth launchd service | `cloudflared`, an outbound connection only; the Mac opens no port to the internet |
| Worker | Cloudflare | Forwards the public routes to the tunnel, and only under a secret path |
| Site | Vercel, at your address | The browser app as static files, plus rewrites that send the server's routes to the Worker |

```text
team.example.org (Vercel)
  the browser app                     static files
  /health /join /v1/* /ota/* ...      rewrites
    → Worker at <name>.<subdomain>.workers.dev/<key>/...
      → Cloudflare Tunnel (outbound from the Mac)
        → 127.0.0.1:<port>, the Servant server
```

Why three hops: the address's DNS was at Vercel, so a Cloudflare Tunnel could not be given that name directly, and nothing was allowed to change another DNS zone. A Worker reaches a tunnel through a Workers VPC service with no DNS record at all. If your address is in a Cloudflare zone you control, skip the Worker and Vercel: give the tunnel the hostname and follow [deployment.md](deployment.md#public-tunnel-and-discovery).

Everything the team's apps send is still encrypted to the Mac's key ([encryption.md](encryption.md)). Vercel and Cloudflare carry it and see what [relay-transport.md](relay-transport.md) says a relay sees.

## You need

- A Mac that stays awake and online, with Node 22.13 or newer, `git`, `gh` signed in, and [uv](https://docs.astral.sh/uv/).
- A Cloudflare account that `wrangler` is signed in to (`npx wrangler login`), and `cloudflared` (`brew install cloudflared`).
- A Vercel account that holds the address's domain, with the `vercel` command signed in.
- A key for the model: an Anthropic API key, or Google credentials for Claude on Vertex ([agent.md](agent.md)).

## The steps

Set these once. Every command below uses them.

```sh
NAME="Team"                                   # shown in the app
DOMAIN=team.example.org                       # the address people use
PORT=8791                                     # any free local port
RUNTIME="$HOME/.local/share/servant-team"     # everything of this server lives here
LABEL=org.example.servant-team                # launchd label prefix
REPO=example-org/example-app                  # the project's GitHub repository
PROJECT="Example app"                         # the project's name
CHECKOUT="$HOME/projects/example-app"         # where Agent works on it
NODE="$(command -v node)"                     # a Node 22.13+; with nvm: ~/.nvm/versions/node/v22.x.y/bin/node
```

### 1. The code

```sh
git clone https://github.com/slavingia/servant.git ~/servant && cd ~/servant
gh repo clone "$REPO" "$CHECKOUT"
```

### 2. mote, in the server's own folder

A mote kept beside the server is not changed by anyone upgrading their own, and Servant needs one that knows `--json`, `--tools` and `--user`.

```sh
mkdir -p "$RUNTIME/tools" && chmod 700 "$RUNTIME"
UV_TOOL_DIR="$RUNTIME/tools/uv" UV_TOOL_BIN_DIR="$RUNTIME/tools/bin" \
  uv tool install git+https://github.com/slavingia/mote
"$RUNTIME/tools/bin/mote" --help | grep -e --tools -e --user     # both must show
```

### 3. The server's settings and its project, before the first install

The installer writes `config.json` only when there is none, so writing it first is how the address, the port and the download link get in.

```sh
umask 077; mkdir -p "$RUNTIME/data/agent/home"
cat > "$RUNTIME/data/config.json" <<EOF
{
  "name": "$NAME",
  "agentName": "Agent",
  "host": "127.0.0.1",
  "port": $PORT,
  "publicUrl": "https://$DOMAIN",
  "joinUrl": "https://$DOMAIN",
  "webUrl": "https://$DOMAIN",
  "downloads": { "mac": "https://github.com/slavingia/servant/releases/latest" },
  "discovery": "off",
  "discoveryUrl": "",
  "agent": { "command": "$RUNTIME/tools/bin/mote", "cwd": "$CHECKOUT" }
}
EOF
cat > "$RUNTIME/data/projects.json" <<EOF
{
  "people": { "your-github-login": "Your Name In Servant" },
  "projects": [{
    "id": "example-app", "name": "$PROJECT", "description": "", "notes": "",
    "repo": "$REPO", "path": "$CHECKOUT", "workflow": "pr", "rules": [],
    "owners": ["your-github-login"],
    "access": { "merge": ["your-github-login"], "write": [], "read": [] }
  }]
}
EOF
```

- `webUrl` is where the join page sends "Continue in browser". It is your own address because step 6 puts the browser app there.
- `downloads.mac` is the Mac app on GitHub, for networks that block other download pages.
- `workflow` is `"pr"` or `"main"` ([projects.md](projects.md)).

Give the agent's home an owner, which mote will not run without:

```sh
MOTE_HOME="$RUNTIME/data/agent/home" MOTE_OWNER="Your Name (Your team)" "$RUNTIME/tools/bin/mote" state
```

### 4. Install and start the server

```sh
deploy/mac/install.sh --name "$NAME" --port "$PORT" --runtime "$RUNTIME" --data "$RUNTIME/data" \
  --label "$LABEL" --node "$NODE" --mote "$RUNTIME/tools/bin/mote" --no-open
curl -s "http://127.0.0.1:$PORT/health"        # {"ok":true,"name":"Team"}
grep -h "agent:" "$RUNTIME"/logs/*.log         # agent: <mote> with its home at <home>
```

The admin command is `$RUNTIME/servant`. The installer prints a sign-in link that works only on this Mac; keep it out of logs.

### 5. The tunnel and the Worker

```sh
npx wrangler@4 tunnel create servant-team                      # prints the tunnel's ID
TUNNEL=<that ID>; ACCOUNT=<your Cloudflare account ID, from: npx wrangler@4 whoami>
```

Save the tunnel's token to a private file. It comes from Cloudflare's API (`GET /accounts/$ACCOUNT/cfd_tunnel/$TUNNEL/token`, with wrangler's own sign-in or an API token), and it is a credential: never print it or put it in a command line.

```sh
mkdir -p "$RUNTIME/tunnel"        # write the token to "$RUNTIME/tunnel/token", mode 0600
```

Run `cloudflared` as a launch agent. Save this as `~/Library/LaunchAgents/$LABEL.tunnel.plist` with the paths written out in full, then `launchctl bootstrap gui/$(id -u) <that file>`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>LABEL.tunnel</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/cloudflared</string><string>tunnel</string><string>--no-autoupdate</string>
    <string>--protocol</string><string>http2</string><string>run</string>
    <string>--token-file</string><string>RUNTIME/tunnel/token</string>
  </array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>RUNTIME/logs/tunnel.log</string>
  <key>StandardErrorPath</key><string>RUNTIME/logs/tunnel.log</string>
</dict></plist>
```

`$RUNTIME/logs/tunnel.log` shows `Registered tunnel connection` four times when it is up. Then the Worker, from [`deploy/custom-domain/`](../deploy/custom-domain):

```sh
npx wrangler@4 vpc service create servant-team --type http --tunnel-id "$TUNNEL" --ipv4 127.0.0.1 --http-port "$PORT"
mkdir -p "$RUNTIME/edge/worker" && cd "$RUNTIME/edge/worker"
cp ~/servant/deploy/custom-domain/worker.mjs .
cp ~/servant/deploy/custom-domain/wrangler.example.jsonc wrangler.jsonc    # set name, ORIGIN_PORT and the VPC service ID
openssl rand -hex 24 > origin-key && chmod 600 origin-key
npx wrangler@4 deploy
npx wrangler@4 secret put ORIGIN_KEY < origin-key
ORIGIN="https://servant-team.<your-subdomain>.workers.dev/$(cat origin-key)"
curl -s "$ORIGIN/health"                              # {"ok":true,...}
curl -s -o /dev/null -w '%{http_code}\n' "$ORIGIN/admin/releases"     # 404
```

The Worker forwards only the routes a phone or a visitor needs, and only under the key, so the address of the Worker alone reaches nothing.

### 6. The browser app and your address, on Vercel

```sh
cd ~/servant && npm ci --prefix app --ignore-scripts
(cd app && npx expo export -p web --output-dir dist)
mkdir -p "$RUNTIME/edge/site/public" && cd "$RUNTIME/edge/site"
cp -R ~/servant/app/dist/{_expo,assets,favicon.ico,index.html,sw.js} public/
node ~/servant/deploy/custom-domain/vercel-json.mjs "$ORIGIN" > vercel.json && chmod 600 vercel.json
vercel link --yes --project servant-team
vercel deploy --prod --yes
vercel domains add "$DOMAIN"
```

Leave the export's own `join`, `privacy`, `support`, `terms`, `site` and `why` folders out, as the `cp` above does: Vercel serves a file before it tries a rewrite, and those pages must come from your server. `vercel.json` holds the key, so it stays out of `public/` and out of git.

### 7. Check it from outside

```sh
for p in "" health v1/server join privacy; do curl -s -o /dev/null -w "%{http_code} /$p\n" "https://$DOMAIN/$p"; done   # all 200
```

Then the encrypted path, which is what the apps use. From `~/servant/server`, this pairs a throwaway member through the public address, reads its own profile, and signs out:

```sh
CODE="$("$RUNTIME/servant" invite --name "Setup check" | sed -n 's/^Invite code: *//p')" DOMAIN="$DOMAIN" DATA="$RUNTIME/data" \
node --experimental-strip-types --no-warnings --input-type=module -e '
import { testFetch } from "./encrypted-test-client.mjs";
import { TERMS_VERSION, TERMS_ITEMS } from "./terms.mjs";
const call = async (method, path, token, body) => {
  const r = await testFetch(process.env.DATA, `https://${process.env.DOMAIN}${path}`, { method, body: body && JSON.stringify(body),
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  return { status: r.status, json: await r.json() };
};
const pair = await call("POST", "/v1/pair", null, { code: process.env.CODE.toLowerCase(), device: "Setup check", terms: { version: TERMS_VERSION, items: TERMS_ITEMS } });
console.log("pair", pair.status);                                            // 201
console.log("me", (await call("GET", "/v1/me", pair.json.token)).status);    // 200
console.log("signout", (await call("POST", "/v1/signout", pair.json.token)).status);   // 200
'
"$RUNTIME/servant" remove-person "Setup check"
```

### 8. Sign in and invite

```sh
"$RUNTIME/servant" invite --owner       # your own one-time sign-in link: open it first
"$RUNTIME/servant" invite               # the join link for your team
```

Send the team the **Web link** line. It opens your address's join page, which offers the browser app and the Mac app from GitHub.

## What is left for a person

- **The model's key.** Nothing above gives Agent a model. Put an Anthropic API key in `"key"` in `$RUNTIME/data/agent/home/config.json` (mode 0600), or set `provider`, `vertex_project` and `vertex_region` there for Vertex, then check with `MOTE_HOME="$RUNTIME/data/agent/home" "$RUNTIME/tools/bin/mote" "say hello"`. Until then the server runs and Agent says it is not set up.
- **Who is in the project.** Only people named in the project see it. After someone joins, add their name to `access` in `projects.json`, or ask Agent to. The file is re-read when it changes.
- **Who gets Agent.** New people start with no agent. An owner sets each person's level in the app ([projects.md](projects.md#api), agent tiers).
- **Keep the Mac awake.** The address answers only while the Mac is on, online and logged in.

## What went wrong, so it does not for you

| What happened | What to do |
| --- | --- |
| `node` on the `PATH` was 20; the installer needs 22.13 | Pass `--node` with the full path of a newer one |
| The default port 8787 was taken by another program | Pass `--port` and write the same port in `config.json` |
| The `mote` on the `PATH` was older than `--tools` and `--user` | Install mote in the server's folder (step 2) and pass `--mote` |
| The address's DNS was at Vercel, and a tunnel needs a hostname in a Cloudflare zone | The Worker and VPC service in step 5, which need no DNS record |
| The static `join` and `privacy` pages in the web export answered instead of the server | Leave those folders out of `public/` (step 6) |
| `vercel domains add <domain> <project>` asked for input | In a linked folder, give the domain alone |
| A new member saw no project | Projects are by name; add people to `access` |
| `node --test deploy/custom-domain/` failed on the folder name | Give the file: `node --test deploy/custom-domain/*.test.mjs` |

## Taking it down

```sh
for s in tunnel worker supervisor; do launchctl bootout "gui/$(id -u)/$LABEL.$s"; rm ~/Library/LaunchAgents/"$LABEL.$s.plist"; done
npx wrangler@4 delete --name servant-team; npx wrangler@4 vpc service delete <service ID>; npx wrangler@4 tunnel delete servant-team
vercel remove servant-team
```

`$RUNTIME/data` holds every message, file and key. Back it up before deleting it, and delete it only if you mean to.
