// The home screen widget and Lock Screen Live Activities: glance.ios.ts on iPhone, glance.android.ts (widget only) on Android. On the web: nothing.
import type { Account, Chat } from './server';

export const glanceSupported = false;
export async function lockScreenAgents() { return false; }
export async function setLockScreenAgents(_on: boolean) {}
export function syncGlance(_a: Account, _chats: Chat[]) { return Promise.resolve(); }
export function clearGlance() { return Promise.resolve(); }
