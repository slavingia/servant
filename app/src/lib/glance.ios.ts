// The home screen widget and the Lock Screen Live Activities on iPhone (see agent-glance.ts for what they show). The
// app keeps them current while it runs; a Live Activity hands the server its push token, so the server keeps it going
// while the phone is locked (server/live-activities.mjs). glance.ts is the same surface doing nothing elsewhere.
import { AppState } from 'react-native';
import { applicationId } from 'expo-application';
import Constants from 'expo-constants';
import { after, type LiveActivity } from 'expo-widgets';
import AgentsWidget from '../../widgets/AgentsWidget';
import AgentActivity from '../../widgets/AgentActivity';
import { activityPlan, chatLink, widgetProps, type AgentActivityProps } from './agent-glance';
import { notificationApi } from './notifications-api';
import type { Account, Chat } from './server';
import { getItem, setItem } from './storage';
import { normalizeTheme } from './theme-colors';

// A build made with SERVANT_IOS_WIDGETS=0 has no widget extension (app.config.js): do nothing then.
export const glanceSupported = Constants.expoConfig?.extra?.iosWidgets !== false;

type Props = AgentActivityProps & { accent?: string };
type Shown = { activity: LiveActivity<Props>; props: Props; token?: string };
const SHOWN_KEY = 'servant.glance.activities';
const LOCK_SCREEN_KEY = 'servant.glance.lockScreen';
const PREVIEWS_FOR_MS = 5 * 60 * 1000;
// An ended activity stays on the Lock Screen a little while to say how it ended.
const LINGER_MS = 10 * 60 * 1000;

const shown = new Map<string, Shown>();
let recovered: Promise<void> | null = null;
let previews: { account: string; value: boolean; at: number } | null = null;
let lockScreen: boolean | null = null;
let queue: Promise<void> = Promise.resolve();

const accountKey = (a: Account) => JSON.stringify([a.serverKey, a.user.id]);

export async function lockScreenAgents() {
  if (lockScreen === null) lockScreen = (await getItem(LOCK_SCREEN_KEY).catch(() => null)) !== 'off';
  return lockScreen;
}
export async function setLockScreenAgents(on: boolean) {
  lockScreen = on;
  await setItem(LOCK_SCREEN_KEY, on ? 'on' : 'off').catch(() => {});
}

// Notifications' "Show sender and message": off keeps chat titles off the Lock Screen too.
async function showPreviews(a: Account) {
  const key = accountKey(a);
  if (previews?.account === key && Date.now() - previews.at < PREVIEWS_FOR_MS) return previews.value;
  try {
    const { preferences } = await notificationApi.settings(a);
    previews = { account: key, value: preferences.contentPreviews !== false, at: Date.now() };
  } catch { if (previews?.account !== key) previews = { account: key, value: false, at: 0 }; }
  return previews.value;
}

async function remember() {
  const ids: Record<string, Props> = {};
  for (const s of shown.values()) ids[s.activity.getId()] = s.props;
  await setItem(SHOWN_KEY, JSON.stringify(ids)).catch(() => {});
}

// Activities outlive the app: pick up the ones a previous launch started, and end any we no longer know.
function recover() {
  recovered ??= (async () => {
    let ids: Record<string, Props> = {};
    try { ids = JSON.parse((await getItem(SHOWN_KEY)) || '{}'); } catch { /* start over */ }
    for (const activity of AgentActivity.getInstances()) {
      const props = ids[activity.getId()];
      if (props?.chatId && !shown.has(props.chatId)) shown.set(props.chatId, { activity, props });
      else await activity.end('immediate').catch(() => {});
    }
  })();
  return recovered;
}

function follow(a: Account, s: Shown) {
  const send = (token: string | null) => {
    if (!token || token === s.token) return;
    s.token = token;
    void notificationApi.liveActivity(a, s.props.chatId, token, { title: s.props.title, accent: s.props.accent, app: applicationId }).catch(() => {});
  };
  s.activity.addPushTokenListener(e => send(e.pushToken));
  void s.activity.getPushToken().then(send, () => {});
}

async function sync(a: Account, chats: Chat[]) {
  const [show, enabled] = await Promise.all([showPreviews(a), lockScreenAgents()]);
  const accent = normalizeTheme(a.theme).primaryColor;
  AgentsWidget.updateSnapshot({ ...widgetProps(chats, { previews: show, now: Date.now() }), accent });
  await recover();
  const plan = activityPlan(chats, new Map([...shown].map(([id, s]) => [id, s.props])), { previews: show, enabled });
  let changed = false;
  for (const props of plan.end) {
    const s = shown.get(props.chatId);
    shown.delete(props.chatId);
    changed = true;
    await s?.activity.end(after(new Date(Date.now() + LINGER_MS)), { ...props, accent }).catch(() => {});
    if (s?.token) void notificationApi.liveActivity(a, props.chatId, null).catch(() => {});
  }
  for (const props of plan.update) {
    const s = shown.get(props.chatId)!;
    s.props = { ...props, accent };
    changed = true;
    await s.activity.update(s.props).catch(() => {});
  }
  // iOS only lets an app start a Live Activity while it is in front.
  if (AppState.currentState === 'active') for (const props of plan.start) {
    try {
      const s: Shown = { activity: AgentActivity.start({ ...props, accent }, chatLink(props.chatId)), props: { ...props, accent } };
      shown.set(props.chatId, s);
      changed = true;
      follow(a, s);
    } catch { /* Live Activities switched off in Settings, or too many */ }
  }
  if (changed) await remember();
}

// Called with each fresh list of your agent chats.
export function syncGlance(a: Account, chats: Chat[]) {
  if (!glanceSupported) return Promise.resolve();
  queue = queue.then(() => sync(a, chats)).catch(() => {});
  return queue;
}

// Signed out: nothing about your chats stays on the Home or Lock Screen.
export function clearGlance() {
  if (!glanceSupported) return Promise.resolve();
  queue = queue.then(async () => {
    AgentsWidget.updateSnapshot(widgetProps(null, { previews: false, now: Date.now() }));
    await recover();
    for (const s of shown.values()) await s.activity.end('immediate').catch(() => {});
    shown.clear();
    previews = null;
    await remember();
  }).catch(() => {});
  return queue;
}
