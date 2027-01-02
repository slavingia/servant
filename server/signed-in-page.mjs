// Where Login.gov sends someone back (oidc.mjs). A browser goes straight on to the web app. The phone and Mac apps are
// opened by their own address, with a button for when the browser wants a tap first.
import crypto from "node:crypto";
import { pageStyle } from "./page-style.mjs";

export function signedInPage({ back, webUrl, theme }) {
  if (back?.client === "web") {
    const app = new URL("/pair", webUrl);
    app.searchParams.set("done", back.done);
    return { status: 302, headers: { Location: app.href }, body: "" };
  }
  const nonce = crypto.randomBytes(16).toString("base64");
  // `done` is base64url, made by this server: nothing in it can end the attribute.
  const link = back && `servant://pair?done=${back.done}`;
  const said = back
    ? `<h1>Go back to Servant</h1><p>Servant should open by itself. If it doesn't, use the button.</p><a class="primary full" id="open" href="${link}">Open Servant</a>`
    : `<h1>Start again in Servant</h1><p>This sign-in expired or was already used. Go back to Servant and sign in again.</p>`;
  return {
    status: back ? 200 : 400,
    headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` },
    body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Servant</title><style nonce="${nonce}">${pageStyle(theme)}
main{max-width:472px;margin:0 auto;padding:48px 16px}</style></head><body><main>${said}</main>${back ? `<script nonce="${nonce}">location.href=document.getElementById("open").href</script>` : ""}</body></html>`,
  };
}
