/** `code` is empty for the open link of a server people sign in to with Login.gov. */
export type Invite = { code: string; server?: string; discovery?: string; serverKey?: string };

const CODE = /^[0-9A-Z]{5}-?[0-9A-Z]{5}$/i;

/** What an invite link looks like, shown under the field on Welcome. Made up: the address and code are placeholders. */
export const INVITE_EXAMPLE = "https://servant.example.gov/join?code=ABCDE-FGH23";

/** The joining page for a link: /pair reads these. */
export const pairHref = (invite: Invite) => ({ pathname: "/pair" as const, params: { code: invite.code, key: invite.serverKey ?? "", d: invite.discovery ?? "", server: invite.server ?? "" } });

// Accepts a servant://pair?code=…&d=… link (from a QR code, a tap or a paste).
export function parseInvite(input: string): Invite | null {
  const text = input.trim();
  if (!text) return null;
  // servant://pair?… or the web form https://<server>/join?… (same parameters).
  const match = text.match(/servant:\/\/pair\?[^\s]+/i) || text.match(/https:\/\/[^\s/?#]+\/join\?[^\s]+/i);
  if (!match) return null;
  const query = match[0].slice(match[0].indexOf("?") + 1);
  const params = new URLSearchParams(query);
  const code = params.get("code") || "";
  if (code && !CODE.test(code)) return null;
  // "hub" is the link parameter older servers write; keep reading it.
  const server = params.get("server") || params.get("hub") || undefined;
  const discovery = params.get("d") || undefined;
  if (!server && !discovery) return null;
  if (server && !/^https?:\/\//.test(server)) return null;
  if (discovery && !/^https:\/\//.test(discovery)) return null;
  const serverKey = params.get("key") || undefined;
  if (serverKey && !/^(02|03)[0-9a-f]{64}$/.test(serverKey)) return null;
  // Without a code there is nothing to ask the server about except by its key.
  if (!code && !serverKey) return null;
  return { ...(serverKey ? { serverKey } : {}), code: code.toUpperCase(), server, discovery };
}

/** servant://pair?done=…: back from signing in with Login.gov. What it carries is useless without what this device kept (sign-in.ts). */
export function parseSignedIn(link: string): string | null {
  const found = link.trim().match(/^servant:\/\/pair\?done=([\w-]{20,100})$/);
  return found ? found[1] : null;
}
