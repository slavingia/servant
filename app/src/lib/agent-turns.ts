import { parsePoster } from "./message-poster.ts";
// One thing the agent did. detail is what it worked on (a command, a search,
// a file, its reasoning); the server only sends it to the owner.
export type AgentStep = { label: string; detail?: string; at: number };
export type AgentTurn = {
  id: string; chatId: string; status: 'queued' | 'running' | 'stopping' | 'completed' | 'cancelled' | 'failed' | 'interrupted' | 'steered';
  accepted: boolean; text: string; assistantText: string; canStop: boolean;
  // Whether a message sent now can join this reply. Missing when the server is too old to say.
  canSteer?: boolean;
  steerRequested?: boolean;
  // Latest plain-language progress line while it runs ("Searching the web").
  activity?: string | null;
  // Every step so far while it runs. Once it's done only the count rides along; the steps are fetched when opened.
  steps?: AgentStep[]; stepCount?: number;
  // When it started running and when it ended, for "Worked for 12 seconds".
  startedAt?: number | null; finishedAt?: number | null;
  // While it runs: how long replies like it usually work, when the server has enough of this person's finished
  // replies to say. pausedMs is time a reply from an earlier version spent waiting for an OK, which was not work.
  usualMs?: number; pausedMs?: number;
  // The reply this turn wrote.
  messageId?: string | null;
  // Why it failed, in words the server wrote for the person. Missing when it can't say, or is too old to.
  problem?: string;
  // In a chat with other people: who this reply answers when it isn't you, and who stopped it when it wasn't them.
  by?: { id: string; name: string }; stoppedBy?: { id: string; name: string };
  createdAt: number; updatedAt: number;
};

const states = new Set(['queued', 'running', 'stopping', 'completed', 'cancelled', 'failed', 'interrupted', 'steered']);
export function activeAgentTurn(turn: AgentTurn | null | undefined) {
  return !!turn && ['queued', 'running', 'stopping'].includes(turn.status);
}
export function agentTurnLabel(turn: AgentTurn) {
  return turn.status === 'queued' ? 'Up next'
    : turn.status === 'stopping' ? 'Stopping' : turn.status === 'cancelled' ? (turn.stoppedBy ? `Stopped by ${turn.stoppedBy.name}` : 'Stopped')
      : turn.status === 'interrupted' ? 'Cut off before it finished' : turn.status === 'failed' ? turn.problem || "The agent couldn't finish" : 'Working on it';
}
// The message is in the chat already, so it can be asked again without writing it a second time.
export function canRetry(turn: AgentTurn | null | undefined) {
  return !!turn && turn.accepted && ['failed', 'interrupted'].includes(turn.status);
}
// The one line shown in the agent's in-progress message.
export function liveAgentLine(turn: AgentTurn | null | undefined, streamed?: string | null) {
  if (turn?.status === 'stopping') return 'Stopping';
  return streamed || turn?.activity || 'Thinking';
}
export function agentTurnDetail(turn: AgentTurn) {
  return turn.status === 'stopping' ? 'What it wrote so far stays here'
      : turn.status === 'queued' ? 'Starts when the agent is free'
        : "You can leave. It'll keep going";
}
export function parseAgentTurn(value: unknown): AgentTurn | null {
  if (!value || typeof value !== 'object') return null;
  const t = value as Record<string, unknown>;
  // A server on an earlier version may still say a reply waits for an OK. Nothing answers one now: it is running.
  const status = t.status === 'waiting_for_approval' ? 'running' : t.status;
  if (typeof t.id !== 'string' || !t.id || typeof t.chatId !== 'string' || typeof status !== 'string' || !states.has(status)
    || typeof t.createdAt !== 'number' || typeof t.updatedAt !== 'number') return null;
  const steps = parseSteps(t.steps);
  return { id: t.id, chatId: t.chatId, status: status as AgentTurn['status'], accepted: t.accepted === true,
    text: typeof t.text === 'string' ? t.text : '', assistantText: typeof t.assistantText === 'string' ? t.assistantText : '',
    canStop: t.canStop === true, steerRequested: t.steerRequested === true,
    ...(typeof t.canSteer === 'boolean' ? { canSteer: t.canSteer } : {}),
    activity: typeof t.activity === 'string' && t.activity ? t.activity.slice(0, 80) : null,
    steps, stepCount: typeof t.stepCount === 'number' && t.stepCount > steps.length ? Math.floor(t.stepCount) : steps.length,
    startedAt: typeof t.startedAt === 'number' ? t.startedAt : null, finishedAt: typeof t.finishedAt === 'number' ? t.finishedAt : null,
    ...(typeof t.usualMs === 'number' && t.usualMs > 0 ? { usualMs: t.usualMs, pausedMs: typeof t.pausedMs === 'number' && t.pausedMs > 0 ? t.pausedMs : 0 } : {}),
    ...(typeof t.problem === 'string' && t.problem ? { problem: t.problem.slice(0, 500) } : {}),
    ...(person(t.by) ? { by: person(t.by) } : {}), ...(person(t.stoppedBy) ? { stoppedBy: person(t.stoppedBy) } : {}),
    messageId: typeof t.messageId === 'string' && t.messageId ? t.messageId : null, createdAt: t.createdAt, updatedAt: t.updatedAt };
}
const person = (value: unknown) => parsePoster(value);
function parseSteps(value: unknown): AgentStep[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((s): AgentStep[] => !s || typeof s !== 'object' || typeof s.label !== 'string' || !s.label || typeof s.at !== 'number' ? []
    : [{ label: s.label.slice(0, 80), ...(typeof s.detail === 'string' && s.detail ? { detail: s.detail.slice(0, 200) } : {}), at: s.at }]);
}
// Copy spells out one to nine.
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n: number, unit: string) => `${WORDS[n] ?? n} ${unit}${n === 1 ? '' : 's'}`;
// A length of time the way a person would say it: "12 seconds", "one minute", "one hour and five minutes".
// Past a minute the seconds are dropped.
export function spokenDuration(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return count(seconds, 'second');
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return count(minutes, 'minute');
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest ? `${count(hours, 'hour')} and ${count(rest, 'minute')}` : count(hours, 'hour');
}
// The same length on screen, short enough to read at a glance: "12 sec", "2 min", "1 hr 5 min". Screen readers
// get spokenDuration instead.
export function shortDuration(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}
// Beside the live line once it has been a while: "2 min" ("two minutes" when spoken). Nothing in the first
// minute; the line itself shows it is alive, and a ticking counter is the opposite of calm.
export function workingFor(turn: AgentTurn | null | undefined, now: number, spoken = false) {
  const start = turn?.startedAt ?? turn?.steps?.[0]?.at;
  if (!start || now - start < 60_000) return '';
  return (spoken ? spokenDuration : shortDuration)(Math.floor((now - start) / 60_000) * 60_000);
}
// What is said about time while a reply runs, and the bar that goes with it.
export type ReplyTime = {
  // "about 17 min left", "21 min, longer than usual", "2 min", or nothing.
  text: string;
  // The same for a screen reader: "about 17 minutes left", "21 minutes so far, longer than usual", "two minutes so far".
  spoken: string;
  // How much of the usual time is spent, from 0 to 1. Null when there is no bar to draw.
  progress: number | null;
  // The server said how long replies like this usually work. The words then sit beside the bar, under the
  // line; without an estimate they are how long it has been, beside the line as before.
  estimated: boolean;
};
// How long is likely left, when the server could say how long replies like this usually work (usualMs); how
// long it has been, as before, when it couldn't. Nothing in the first minute either way.
//
// It is an estimate and says so ("about"), in whole minutes rounded up so it never promises less than it
// knows. Once the usual time is spent
// there is nothing left to count down: it says how long it has been and that this is longer than usual, and
// the bar goes. It never reads 0, and never sits full.
export function replyTime(turn: AgentTurn | null | undefined, now: number): ReplyTime {
  const since = workingFor(turn, now), sinceSpoken = workingFor(turn, now, true);
  // The Agent tab's turns come as the server sent them, so the numbers are checked here.
  if (!turn || turn.status !== 'running' || typeof turn.usualMs !== 'number' || !(turn.usualMs > 0) || typeof turn.startedAt !== 'number') {
    return { text: since, spoken: sinceSpoken && `${sinceSpoken} so far`, progress: null, estimated: false };
  }
  const paused = typeof turn.pausedMs === 'number' && turn.pausedMs > 0 ? turn.pausedMs : 0;
  const worked = now - turn.startedAt - paused;
  const left = turn.usualMs - worked;
  const estimate = (text: string, spoken: string, progress: number | null): ReplyTime => ({ text, spoken, progress, estimated: true });
  // No bar yet in the first minute of work, and none once the usual time is spent.
  if (worked < 60_000) return estimate('', '', null);
  if (left <= 0) return estimate(`${since}, longer than usual`, `${sinceSpoken} so far, longer than usual`, null);
  const minutes = Math.ceil(left / 60_000) * 60_000;
  return estimate(`about ${shortDuration(minutes)} left`, `about ${spokenDuration(minutes)} left`, worked / turn.usualMs);
}
// What a finished reply keeps of its work: "Worked for 12 sec" ("12 seconds" when spoken). Null when the server
// didn't time it.
export function workedFor(turn: AgentTurn | null | undefined, spoken = false) {
  if (!turn || turn.status !== 'completed' || !turn.startedAt || !turn.finishedAt || turn.finishedAt < turn.startedAt) return null;
  return `Worked for ${(spoken ? spokenDuration : shortDuration)(turn.finishedAt - turn.startedAt)}`;
}
// Plain "Thinking" gets more reassuring the longer a task runs; real activity lines are left alone.
export function patientLine(line: string, ms: number) {
  if (line !== 'Thinking') return line;
  return ms >= 60_000 ? 'Still working on it' : ms >= 20_000 ? 'Thinking it through' : line;
}
// The steps as a person would retell them. A step with something to show (a command, a file, a thought) is
// always kept. One with nothing to add is said once, where it first happened: "Thinking, Working on it,
// Writing", not the same two lines ten times over.
export function readableSteps(steps: AgentStep[]) {
  const said = new Set<string>();
  return steps.filter(step => { const repeat = said.has(step.label); said.add(step.label); return !!step.detail || !repeat; });
}
// Finished replies by the message they wrote, so each one can say how long it took.
export function workByMessage(turns: AgentTurn[]) {
  return new Map(turns.flatMap((t): [string, AgentTurn][] => t.messageId && workedFor(t) ? [[t.messageId, t]] : []));
}

// What a stopped reply had written stays in the chat as draft_<turn>. This says who stopped it, also once the
// next reply has begun and the line above the message box is about that one.
export function stopsByMessage(turns: AgentTurn[]) {
  return new Map(turns.flatMap((t): [string, string][] => t.status === 'cancelled' ? [[`draft_${t.id}`, agentTurnLabel(t)]] : []));
}

// The server lists newest first. The reply in progress is the one turn that
// has started; everything still queued waits behind it, oldest first.
export function splitTurns(turns: AgentTurn[]) {
  const current = turns.find(t => ['running', 'stopping'].includes(t.status))
    ?? turns.find(t => t.status !== 'queued' && t.status !== 'steered') ?? null;
  const waiting = turns.filter(t => t.status === 'queued').sort((a, b) => a.createdAt - b.createdAt);
  return { current, waiting };
}
// Waiting messages not already shown above (as the reply in progress or the
// chat's first message). A queued turn can be both while it's up next.
export function queuedBelow(waiting: AgentTurn[], shown: (AgentTurn | null | undefined)[]) {
  return waiting.filter(t => !shown.some(s => s?.id === t.id));
}
// A message sent while a reply is running joins that reply, so the agent reads it at its next step. Only text
// can: files wait and are sent after. A reply that is stopping, or hasn't started, or whose agent can't take a
// message mid-task (the server says so; an older server doesn't, and then it's worth asking) takes nothing.
export function joinsReply(current: AgentTurn | null | undefined, text: string, files = 0) {
  return !!current && current.status === 'running' && current.canSteer !== false && !!text.trim() && !files;
}
// While this phone follows its own reply, its list isn't reloaded until that ends. A message the agent has read
// meanwhile still joins the conversation at once: above the reply in progress, where it will stay. Anything
// already shown (by id, or as this phone's own unconfirmed message) is left alone.
export function withRead<M extends { id: string; role: string; text?: string; pending?: boolean; localId?: string }>(shown: M[], history: M[]): M[] {
  const have = new Set(shown.map(m => m.id));
  const mine = new Set(shown.filter(m => m.role === 'user' && m.localId).map(m => m.text));
  const read = history.filter(m => m.role === 'user' && !have.has(m.id) && !mine.has(m.text));
  if (!read.length) return shown;
  const reply = shown.findLastIndex(m => m.role === 'assistant' && !!m.pending);
  return reply < 0 ? [...shown, ...read] : [...shown.slice(0, reply), ...read, ...shown.slice(reply)];
}
// The conversation, top to bottom: what's been said, the messages on their way into the reply in progress, that
// reply, then the messages waiting for it to finish. `said` may already end with this phone's own reply row.
export function inOrder<R>(said: R[], joining: R[], reply: R | null, waiting: R[], isLiveReply: (row: R) => boolean): R[] {
  const at = said.findLastIndex(isLiveReply);
  const before = at < 0 ? said : said.slice(0, at), live = at < 0 ? [] : said.slice(at);
  return [...before, ...joining, ...live, ...(reply ? [reply] : []), ...waiting];
}
