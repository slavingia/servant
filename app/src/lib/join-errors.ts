// What to show when joining or signing in fails. Every problem gets a title, a
// sentence that says what happened, and the one action that can actually fix
// it. "Try again" is offered only when trying again can work.
export type JoinAction = "retry" | "new-link" | "new-invite" | "back" | "sign-in";
export type JoinProblem = { title: string; message: string; action: JoinAction; actionLabel: string };

const NEW_LINK = "Make a new link on the device you already use: Settings, then Link a computer, then Make a link.";

export function describeJoinError(code: string, message: string, { existing = false }: { existing?: boolean } = {}): JoinProblem {
  const fromOtherDevice = existing ? { action: "new-link" as const, actionLabel: "Paste another link" } : { action: "new-invite" as const, actionLabel: "Paste another link" };
  switch (code) {
    case "invite_used":
      return { title: "This link was already used", message: existing ? `Each sign-in link works once. ${NEW_LINK}` : "Each invite link is used once. Ask the person who invited you for a new one.", ...fromOtherDevice };
    case "invite_replaced":
      return { title: "A newer link replaced this one", message: existing ? "Making a new link cancels the old one. Use the newest link from your other device." : "The team's invite link was replaced. Ask for the current one.", ...fromOtherDevice };
    case "invite_expired":
      return { title: "This link expired", message: existing ? `Sign-in links work for ten minutes. ${NEW_LINK}` : "Ask the person who invited you for a new invite link.", ...fromOtherDevice };
    case "invalid_invite":
      return { title: "This link doesn't work", message: existing ? `It isn't a link this workspace knows. ${NEW_LINK}` : "Check that you pasted the whole link, or ask the person who invited you for a new one.", ...fromOtherDevice };
    case "sign_in_expired":
      return { title: "Sign in again", message: "That sign-in expired, was already used, or started on another device.", action: "sign-in", actionLabel: "Sign in again" };
    case "sign_in_cancelled":
      return { title: "You're not signed in yet", message: "You came back before signing in.", action: "sign-in", actionLabel: "Sign in" };
    case "email_not_allowed":
    case "piv_required":
    case "sign_in_failed":
      return { title: "Couldn't sign you in", message, action: "sign-in", actionLabel: "Sign in again" };
    case "sign_in_unavailable":
      return { title: "Sign-in isn't working right now", message, action: "retry", actionLabel: "Try again" };
    case "sign_in_changed":
    case "sign_in_mismatch":
    case "person_removed":
      return { title: "Couldn't sign you in", message, action: "back", actionLabel: "Back" };
    case "rate_limited":
      return { title: "Too many tries", message: "Wait ten minutes, then try again.", action: "back", actionLabel: "Back" };
    case "encryption_required":
      return { title: "This link is too old", message: "This invite came from an older version of Servant. Ask for a new one.", ...fromOtherDevice };
    case "unreachable":
    case "network":
      return { title: "Can't reach the server", message: "Check your connection, then try again.", action: "retry", actionLabel: "Try again" };
    case "draining":
      return { title: "The server is restarting", message: "Give it a moment, then try again.", action: "retry", actionLabel: "Try again" };
    case "server_error":
      return { title: "Something went wrong on the server", message: "Trying again usually works. If it keeps failing, tell the person who runs Servant.", action: "retry", actionLabel: "Try again" };
    default:
      return { title: "Couldn't sign in", message: message || "Something went wrong.", action: "retry", actionLabel: "Try again" };
  }
}

// Left of the countdown on Link a computer: "Works once, for 8:32 more".
export function countdownText(expiresAt: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
