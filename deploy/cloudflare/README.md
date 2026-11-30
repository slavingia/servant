# The browser app on Cloudflare

This directory puts Servant's browser app (the web export of `app/`) on Cloudflare as a Worker with static files, and
`.github/workflows/web-deploy.yml` does it on every push to `main` that touches the app. The server, its data and the
phone apps are not part of this: the browser app is static files that talk to a Servant server like any other app.

## What is served

| Address | What answers |
| --- | --- |
| `/` | The homepage, `site/index.html` (`worker.mjs`). With no homepage in the build, the app. |
| `/join`, `/privacy`, `/support`, `/terms` | The pages in `app/public/`, with no redirect. |
| a file (`/_expo/...`, `/assets/...`, `/sw.js`) | The file. |
| anything else | The app, which routes the address itself. |

## Set it up once

1. In Cloudflare, add the domain to your account, and create an API token from the **Edit Cloudflare Workers** template.
2. In the repository's settings, under Secrets and variables > Actions:

   | Kind | Name | Value |
   | --- | --- | --- |
   | Secret | `CLOUDFLARE_API_TOKEN` | the token |
   | Secret | `CLOUDFLARE_ACCOUNT_ID` | the account id shown on the Workers page |
   | Variable | `SERVANT_WEB_DOMAIN` | the domain, for example `servant.example.gov`. The workflow does nothing until this is set. |
   | Variable | `SERVANT_WEB_WORKER` | optional: the Worker's name (default `servant-web`) |
   | Variable | `SERVANT_WEB_WORKSPACE` | optional: the server the app offers first, as the JSON the desktop build takes (`server`, `serverKey`, `discovery`: public values only) |

3. Push to `main`, or run **Web deploy** by hand from the Actions tab. The last step reads the live site and fails if it
   is not serving the build that was just made.

The domain is attached as the Worker's custom domain. If the domain already has a DNS record for that name (from another
host), remove the record first or the deploy stops and says so.

## Your own homepage, from another repository

The homepage checked in at `app/public/site/` can be replaced by one kept elsewhere, for example in a private repository:

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `SERVANT_WEB_HOME_REPO` | `owner/repository`: plain files with `index.html` at the top |
| Secret | `SERVANT_WEB_HOME_KEY` | the private half of a read-only deploy key added to that repository |
| Variable | `SERVANT_WEB_HOME_GATE` | optional: `key` hides the homepage unless the address carries `?key=...` (any value), and asks search engines to stay away. It hides the page; it is not a password. |

`overlay-site.mjs` copies that repository into `site/`, points each page's relative links there, and gives every other
top-level page or PDF a short address (`/deck` for `deck.html`). `tools/`, `README.md` and Git's own files are left out.

To deploy when the homepage changes, have its repository send this one a `repository_dispatch` event of type
`homepage-changed` (a token with access to this repository's contents is needed for that).

## By hand, and before you trust a change

```sh
npm ci --prefix app
(cd app && npx expo export -p web --output-dir dist)
node --test deploy/cloudflare/*.test.mjs
npx wrangler@4 dev --config deploy/cloudflare/wrangler.jsonc --port 8937      # look at it locally
npx wrangler@4 deploy --config deploy/cloudflare/wrangler.jsonc --name <worker> --domain <domain>
```
