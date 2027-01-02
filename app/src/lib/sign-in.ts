import type { Invite } from "./invite";
import { getItem, removeItem, setItem } from "./storage";

// A sign-in with Login.gov that has left the app and not come back yet. The secret stays on this device: the page the
// provider sends someone back to has only the other half, so neither half signs anyone in alone (docs/login-gov.md).
export type PendingSignIn = { id: string; secret: string; invite: Invite; until: number };
const KEY = "servant.signing-in";

export const keepSignIn = (pending: PendingSignIn) => setItem(KEY, JSON.stringify(pending));
export const forgetSignIn = () => removeItem(KEY);
export async function pendingSignIn(now = Date.now()): Promise<PendingSignIn | null> {
  try {
    const kept = JSON.parse((await getItem(KEY)) || "null") as PendingSignIn | null;
    return kept && typeof kept.id === "string" && typeof kept.secret === "string" && typeof kept.invite?.code === "string" && kept.until > now ? kept : null;
  } catch { return null; }
}
