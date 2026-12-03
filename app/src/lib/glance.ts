// The home screen widget and Lock Screen Live Activities exist on iPhone only (glance.ios.ts). Elsewhere: nothing.
import type { Account, Chat } from './server';

export const glanceSupported = false;
export async function lockScreenAgents() { return false; }
export async function setLockScreenAgents(_on: boolean) {}
export function syncGlance(_a: Account, _chats: Chat[]) { return Promise.resolve(); }
export function clearGlance() { return Promise.resolve(); }
