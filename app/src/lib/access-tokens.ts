// Personal access tokens (docs/access-tokens.md): the words the Access tokens screen shows. The server decides
// everything; this says it plainly.
export type AccessToken = { id: string; name: string; hint: string; createdAt: number; expiresAt: number; lastUsedAt?: number; revokedAt?: number; state: "active" | "expired" | "revoked" };
/** Whether the setup can be emailed to the person: their own confirmed address, or why not and what to do. */
export type SetupEmail = { to: string | null; ready: boolean; why: string | null };
/** What became of the email asked for: sent (with the token in it or not), or why it was not. */
export type Emailed = { sent: boolean; to: string | null; withToken?: boolean; error?: string };
export type AccessTokensPage = { enabled: boolean; tokens: AccessToken[]; defaultDays: number; address: string | null; email?: SetupEmail };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (at: number, now: number) => { const d = new Date(at); return `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === new Date(now).getFullYear() ? "" : `, ${d.getFullYear()}`}`; };

/** Where a token stands, in a line: "Ends Feb 18 · last used Nov 20", "Expired Nov 2", "Revoked Nov 20". */
export function tokenLine(token: AccessToken, now = Date.now()): string {
  if (token.state === "revoked") return `Revoked ${day(token.revokedAt ?? now, now)}`;
  if (token.state === "expired") return `Expired ${day(token.expiresAt, now)}`;
  return `Ends ${day(token.expiresAt, now)} · ${token.lastUsedAt ? `last used ${day(token.lastUsedAt, now)}` : "never used"}`;
}
/** Live tokens first, newest first; then the ones that no longer work. */
export const orderTokens = (tokens: readonly AccessToken[]) => [...tokens].sort((a, b) => Number(a.state !== "active") - Number(b.state !== "active") || b.createdAt - a.createdAt);

/** How long a new token lasts: the choices offered, in days. */
export const TOKEN_DAYS = [7, 30, 90, 365] as const;
export const daysLabel = (days: number) => days === 7 ? "1 week" : days === 365 ? "1 year" : `${days} days`;

/** What to do with a token that was just made, for a shell where nothing can be installed. */
export function shellSetup(address: string | null, token: string): string {
  return [`$env:SERVANT_TOKEN = "${token}"`, `$Servant = "${address ?? "https://your-server/api/v1"}"`, `$Headers = @{ Authorization = "Bearer $env:SERVANT_TOKEN" }`, `Invoke-RestMethod "$Servant/me" -Headers $Headers`].join("\n");
}
export const OFF_LINE = "This server doesn't use access tokens yet. An owner can turn them on in the server's config.json.";
export const WHAT_LINE = "A token lets a script or a shell act as you, without the app: see prototypes, send one for review, and message your agent. It can't read channels, direct messages or cases. Keep it like a password.";

/** The switch on the new-token form: on unless the person turns it off, whenever the server can send it. */
export const emailSetupLabel = (email: SetupEmail | undefined) => email?.ready && email.to ? `Email the setup to ${email.to}` : "Email the setup to me";
export const EMAIL_SETUP_HINT = "The server's address and the lines to paste into PowerShell, so they are on the computer where you will use the token.";
export const EMAIL_TOKEN_LABEL = "Also put this token in the email";
export const EMAIL_TOKEN_HINT = "Off unless you turn it on. Anyone who can read that email can act as you until the token ends or you revoke it.";
/** What the new-token panel says about the email. */
export function emailedLine(emailed: Emailed | null | undefined): string | null {
  if (!emailed) return null;
  if (!emailed.sent) return `The setup was not emailed. ${emailed.error ?? "Copy the lines here"}`;
  return emailed.withToken ? `The setup was emailed to ${emailed.to}, with this token in it. Delete that email once you have pasted the token.` : `The setup was emailed to ${emailed.to}, without the token. Copy the token here and paste it into the first line.`;
}
