export type NotificationRoute = { pathname: '/entitlements' } | { pathname: '/usage' } | { pathname: '/chat/[id]'; params: { id: string } };
// Where a tap on an alert goes. An alert about a channel or a direct message, sent before they were removed, opens
// nothing: there is no page for it any more.
export function notificationRoute(data: Record<string, unknown>, userId: string, deviceId: string): NotificationRoute | null {
  if (data.userId !== userId || data.deviceId !== deviceId) return null;
  // An entitlement request, decision or refused host (docs/entitlements.md) opens the Entitlements screen.
  if (data.page === 'entitlements') return { pathname: '/entitlements' };
  // A raised daily limit opens what you have used.
  if (data.page === 'usage') return { pathname: '/usage' };
  if (typeof data.chatId === 'string' && /^cht_[A-Za-z0-9_-]{1,80}$/.test(data.chatId)) return { pathname: '/chat/[id]', params: { id: data.chatId } };
  return null;
}
