import { request, type Account } from './server';
import type { WebPushRegistration } from './web-push';
/** `all` and `mentions` are the same now that every alert is about a chat; `all` is from before, and stays as it was saved. */
export type NotificationPreferences = { mode: 'all' | 'mentions' | 'none'; previews: boolean; contentPreviews?: boolean; pausedUntil: number };
/** `webPushKey`: the server's public key for browser push (web-push.ts). Absent on a server that cannot send to a browser yet. */
export type NotificationSettings = { preferences: NotificationPreferences; registered: boolean; deviceId: string; webPushKey?: string };
export const defaultNotifications: NotificationPreferences = { mode: 'mentions', previews: true, contentPreviews: true, pausedUntil: 0 };
export const notificationApi = {
  settings: (a: Account, signal: AbortSignal = AbortSignal.timeout(15000)) => request(a, '/v1/notifications', { signal }).then(r => r.json() as Promise<NotificationSettings>),
  /** `app`: this build's bundle id or package, so a server that holds push credentials for more than one app uses the right ones. */
  register: (a: Account, token: string | null, platform?: string, aggregateBadge = false, app?: string | null) => request(a, '/v1/notifications', { signal: AbortSignal.timeout(15000), method: 'PUT', body: JSON.stringify({ token, platform, environment: 'production', aggregateBadge, ...(app ? { app } : {}) }) }).then(r => r.json() as Promise<NotificationSettings>),
  /** A browser: its push subscription, so the server can alert it while Servant is closed. */
  registerBrowser: (a: Account, registration: WebPushRegistration) => request(a, '/v1/notifications', { signal: AbortSignal.timeout(15000), method: 'PUT', body: JSON.stringify(registration) }).then(r => r.json() as Promise<NotificationSettings>),
  update: (a: Account, prefs: Partial<NotificationPreferences>) => request(a, '/v1/notifications', { signal: AbortSignal.timeout(15000), method: 'PATCH', body: JSON.stringify(prefs) }).then(r => r.json() as Promise<NotificationSettings>),
  /** A Live Activity following an agent reply on this iPhone: its push token, so the server can update it while the phone is locked.
   * `title` is what the Lock Screen shows (already "Agent" when previews are off). A null token stops the updates. */
  liveActivity: (a: Account, chatId: string, token: string | null, details: { title?: string; accent?: string; app?: string | null } = {}) => request(a, '/v1/notifications/live-activities', { signal: AbortSignal.timeout(15000), method: 'PUT', body: JSON.stringify({ chatId, token, environment: 'production', ...details }) }),
  presence: (a: Account, conversation: string | null, active: boolean) => request(a, '/v1/notifications/presence', { signal: AbortSignal.timeout(15000), method: 'POST', body: JSON.stringify({ conversation, active }) }),
};
