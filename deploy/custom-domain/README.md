# A server at your own address, through a Worker

For a server whose address has its DNS somewhere other than Cloudflare (Vercel, for example), so a Cloudflare Tunnel cannot be given that hostname. The steps, with every command, are in [how-to-setup.md](../../docs/how-to-setup.md#5-the-tunnel-and-the-worker).

| File | What it is |
| --- | --- |
| `worker.mjs` | A Cloudflare Worker that forwards the server's public routes to the Mac through a Workers VPC service and a tunnel. It answers only under a secret path, so its own address reaches nothing. |
| `wrangler.example.jsonc` | Its settings. Copy to `wrangler.jsonc` outside the checkout and fill in the name, port and VPC service ID. |
| `vercel-json.mjs` | Prints the `vercel.json` that serves the browser app and rewrites the server's routes to the Worker: `node vercel-json.mjs https://<worker>.<subdomain>.workers.dev/<key>`. |

The Worker never forwards `/admin`, and the server's supervisor refuses it as well. The visitor's address is passed on so that pairing limits count each visitor, not the Worker. Nothing here holds a key of the server's: requests under `/v1/` are already encrypted to it ([encryption.md](../../docs/encryption.md)).

```sh
node --test deploy/custom-domain/*.test.mjs
```
