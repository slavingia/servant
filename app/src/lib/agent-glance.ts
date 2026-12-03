// What the home screen widget and the Lock Screen Live Activity show about your agent chats. Pure: the native side
// (glance.ios.ts) only hands these props to expo-widgets. The server builds the same Live Activity props when it
// pushes an update while the app is closed (server/live-activities.mjs, activityProps): keep the two in step.
import type { AgentTurn } from './agent-turns.ts';

type GlanceChat = { id: string; title: string; updatedAt: number; archived?: boolean; readOnly?: boolean; unread?: number; latestTurn?: AgentTurn | null };

export type GlanceRow = { id: string; title: string; line: string; working: boolean; unread: number };
export type AgentsWidgetProps = {
  signedIn: boolean;
  // Whether chat titles may show where anyone can see them (the Lock Screen). Notifications' "Show sender and message".
  previews: boolean;
  working: number; unread: number;
  rows: GlanceRow[];
  updatedAt: number;
};
export type AgentActivityProps = {
  chatId: string; title: string; line: string;
  state: 'working' | 'queued' | 'stopping' | 'replied' | 'stopped' | 'failed';
  // When the reply started running, for the timer. 0 while it waits its turn.
  startedAt: number;
  steps: number;
};

export const WIDGET_ROWS = 6;
// iOS shows a handful of Live Activities per app at most; three agents at once is plenty to follow.
export const MAX_ACTIVITIES = 3;
export const NEW_CHAT = 'New chat';

const working = (turn?: AgentTurn | null) => !!turn && ['queued', 'running', 'stopping'].includes(turn.status);
const titleOf = (chat: { title: string }) => chat.title?.trim() || NEW_CHAT;

export function turnLine(turn: AgentTurn | null | undefined): string {
  if (!turn) return '';
  switch (turn.status) {
    case 'queued': return 'Up next';
    case 'stopping': return 'Stopping';
    case 'running': return turn.activity || 'Thinking';
    case 'completed': case 'steered': return 'Replied';
    case 'cancelled': return 'Stopped';
    case 'interrupted': return 'Cut off before it finished';
    default: return "Couldn't finish";
  }
}

const own = (chats: GlanceChat[]) => chats.filter(c => !c.archived && !c.readOnly);

export function widgetProps(chats: GlanceChat[] | null, { previews, now }: { previews: boolean; now: number }): AgentsWidgetProps {
  if (!chats) return { signedIn: false, previews, working: 0, unread: 0, rows: [], updatedAt: now };
  const mine = own(chats);
  // Working chats first, then the newest.
  const sorted = [...mine].sort((a, b) => Number(working(b.latestTurn)) - Number(working(a.latestTurn)) || b.updatedAt - a.updatedAt);
  return {
    signedIn: true, previews, updatedAt: now,
    working: mine.filter(c => working(c.latestTurn)).length,
    unread: mine.reduce((sum, c) => sum + (Number.isInteger(c.unread) && c.unread! > 0 ? c.unread! : 0), 0),
    rows: sorted.slice(0, WIDGET_ROWS).map(c => ({
      id: c.id, title: titleOf(c), working: working(c.latestTurn), unread: Number.isInteger(c.unread) && c.unread! > 0 ? c.unread! : 0,
      line: c.latestTurn ? turnLine(c.latestTurn) : '',
    })),
  };
}

export function activityProps(chat: GlanceChat, { previews }: { previews: boolean }): AgentActivityProps {
  const turn = chat.latestTurn;
  const state: AgentActivityProps['state'] = !turn ? 'replied'
    : turn.status === 'queued' ? 'queued' : turn.status === 'running' ? 'working' : turn.status === 'stopping' ? 'stopping'
      : turn.status === 'completed' || turn.status === 'steered' ? 'replied' : turn.status === 'cancelled' ? 'stopped' : 'failed';
  return {
    chatId: chat.id, title: previews ? titleOf(chat) : 'Agent', line: turnLine(turn) || 'Replied', state,
    startedAt: turn?.startedAt ?? 0, steps: turn?.stepCount ?? turn?.steps?.length ?? 0,
  };
}

// Which Live Activities to start, update and end, given your chats and the ones already showing (by chat id).
// Only your own chats with a reply working get one, newest first, at most MAX_ACTIVITIES.
export function activityPlan(chats: GlanceChat[], showing: Map<string, AgentActivityProps>, { previews, enabled }: { previews: boolean; enabled: boolean }) {
  const live = enabled ? own(chats).filter(c => working(c.latestTurn)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_ACTIVITIES) : [];
  const liveIds = new Set(live.map(c => c.id));
  const byId = new Map(chats.map(c => [c.id, c]));
  const start: AgentActivityProps[] = [], update: AgentActivityProps[] = [], end: AgentActivityProps[] = [];
  for (const chat of live) {
    const next = activityProps(chat, { previews });
    const shown = showing.get(chat.id);
    if (!shown) start.push(next);
    else if (!sameActivity(shown, next)) update.push(next);
  }
  for (const [id, shown] of showing) {
    if (liveIds.has(id)) continue;
    // Ended: show how it ended. A chat gone from the list (deleted, archived) or with this switched off just closes.
    const chat = byId.get(id);
    end.push(chat && enabled && !chat.archived ? activityProps(chat, { previews }) : { ...shown, state: 'stopped', line: 'Stopped' });
  }
  return { start, update, end };
}

export function sameActivity(a: AgentActivityProps, b: AgentActivityProps) {
  return a.chatId === b.chatId && a.title === b.title && a.line === b.line && a.state === b.state && a.startedAt === b.startedAt && a.steps === b.steps;
}

// Where a tap on the widget or a Live Activity opens the app.
export const chatLink = (id: string) => `servant:///chat/${encodeURIComponent(id)}`;
export const AGENT_LINK = 'servant:///agent';
