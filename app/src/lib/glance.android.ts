// The home screen widget on Android (widgets/AgentsWidget.android.tsx). Android has no Live Activities, so there is
// no Lock Screen part: glanceSupported stays false and the Lock Screen toggle is not shown.
import { Appearance } from 'react-native';
import AgentsWidget from '../../widgets/AgentsWidget';
import { widgetProps } from './agent-glance';
import type { Account, Chat } from './server';
import { normalizeTheme } from './theme-colors';

export const glanceSupported = false;
export async function lockScreenAgents() { return false; }
export async function setLockScreenAgents(_on: boolean) {}

type Snapshot = Parameters<typeof AgentsWidget.updateSnapshot>[0];

let queue: Promise<void> = Promise.resolve();
let last: Snapshot | null = null;

function push(props: Snapshot) {
  last = props;
  queue = queue.then(() => AgentsWidget.updateSnapshot(props)).catch(() => {});
  return queue;
}

// The widget is drawn with fixed colors for the light or dark mode of the moment, and Android does not redraw it when
// the mode changes. When the app sees the change, draw it again with the same content so it matches.
Appearance.addChangeListener(() => { if (last) void push(last); });

// Called with each fresh list of your agent chats. The home screen widget shows chat titles, as on iPhone.
export function syncGlance(a: Account, chats: Chat[]) {
  const accent = normalizeTheme(a.theme).primaryColor;
  return push({ ...widgetProps(chats, { previews: true, now: Date.now() }), accent });
}

// Signed out: nothing about your chats stays on the home screen.
export function clearGlance() {
  return push(widgetProps(null, { previews: false, now: Date.now() }));
}
