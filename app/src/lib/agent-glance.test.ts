import { test } from "node:test";
import assert from "node:assert/strict";
import { activityPlan, activityProps, chatLink, MAX_ACTIVITIES, turnLine, widgetProps, type AgentActivityProps } from "./agent-glance.ts";
import type { AgentTurn } from "./agent-turns.ts";

const turn = (status: AgentTurn["status"], extra: Partial<AgentTurn> = {}): AgentTurn => ({
  id: `t_${status}`, chatId: "c", status, accepted: true, text: "", assistantText: "", canStop: false, createdAt: 1, updatedAt: 1, ...extra,
});
const chat = (id: string, updatedAt: number, latestTurn: AgentTurn | null = null, extra = {}) => ({ id, title: `Chat ${id}`, updatedAt, latestTurn, ...extra });

test("the progress line says what the reply is doing, then how it ended", () => {
  assert.equal(turnLine(turn("running", { activity: "Running a command" })), "Running a command");
  assert.equal(turnLine(turn("running")), "Thinking");
  assert.equal(turnLine(turn("queued")), "Up next");
  assert.equal(turnLine(turn("stopping")), "Stopping");
  assert.equal(turnLine(turn("completed")), "Replied");
  assert.equal(turnLine(turn("cancelled")), "Stopped");
  assert.equal(turnLine(turn("failed")), "Couldn't finish");
  assert.equal(turnLine(null), "");
});

test("the widget lists working chats first, then the newest, and counts only your own open chats", () => {
  const props = widgetProps([
    chat("a", 30, turn("completed"), { unread: 2 }),
    chat("b", 10, turn("running", { activity: "Reading a file" })),
    chat("c", 50, null, { archived: true, unread: 4 }),
    chat("d", 40, turn("running"), { readOnly: true }),
    chat("e", 20, null, { title: "  " }),
  ], { previews: true, now: 99 });
  assert.equal(props.signedIn, true);
  assert.equal(props.working, 1);
  assert.equal(props.unread, 2);
  assert.deepEqual(props.rows.map(r => r.id), ["b", "a", "e"]);
  assert.deepEqual(props.rows[0], { id: "b", title: "Chat b", line: "Reading a file", working: true, unread: 0 });
  assert.equal(props.rows[2].title, "New chat");
  assert.equal(props.updatedAt, 99);
});

test("signed out, the widget says so and lists nothing", () => {
  assert.deepEqual(widgetProps(null, { previews: false, now: 5 }), { signedIn: false, previews: false, working: 0, unread: 0, rows: [], updatedAt: 5 });
});

test("a Live Activity hides the chat's title when previews are off", () => {
  const c = chat("a", 1, turn("running", { activity: "Editing a file", startedAt: 1000, stepCount: 3 }));
  assert.deepEqual(activityProps(c, { previews: true }), { chatId: "a", title: "Chat a", line: "Editing a file", state: "working", startedAt: 1000, steps: 3 });
  assert.equal(activityProps(c, { previews: false }).title, "Agent");
});

test("plan: start for working chats, update what changed, end what finished", () => {
  const showing = new Map<string, AgentActivityProps>([
    ["a", activityProps(chat("a", 1, turn("running", { activity: "Thinking" })), { previews: true })],
    ["b", activityProps(chat("b", 1, turn("running")), { previews: true })],
    ["gone", { chatId: "gone", title: "x", line: "Thinking", state: "working", startedAt: 0, steps: 0 }],
  ]);
  const plan = activityPlan([
    chat("a", 5, turn("running", { activity: "Running a command" })),
    chat("b", 4, turn("completed")),
    chat("c", 3, turn("queued")),
  ], showing, { previews: true, enabled: true });
  assert.deepEqual(plan.start.map(p => p.chatId), ["c"]);
  assert.deepEqual(plan.update.map(p => [p.chatId, p.line]), [["a", "Running a command"]]);
  assert.deepEqual(plan.end.map(p => [p.chatId, p.state, p.line]), [["b", "replied", "Replied"], ["gone", "stopped", "Stopped"]]);
});

test("plan: an unchanged activity is left alone, and no more than the cap start", () => {
  const working = Array.from({ length: 5 }, (_, i) => chat(`w${i}`, i, turn("running")));
  const plan = activityPlan(working, new Map(), { previews: true, enabled: true });
  assert.equal(plan.start.length, MAX_ACTIVITIES);
  assert.deepEqual(plan.start.map(p => p.chatId), ["w4", "w3", "w2"]);
  const again = activityPlan(working, new Map(plan.start.map(p => [p.chatId, p])), { previews: true, enabled: true });
  assert.deepEqual(again, { start: [], update: [], end: [] });
});

test("plan: switched off, everything showing ends and nothing starts", () => {
  const shown = activityProps(chat("a", 1, turn("running")), { previews: true });
  const plan = activityPlan([chat("a", 1, turn("running"))], new Map([["a", shown]]), { previews: true, enabled: false });
  assert.equal(plan.start.length, 0);
  assert.deepEqual(plan.end.map(p => p.chatId), ["a"]);
});

test("taps open the chat", () => {
  assert.equal(chatLink("cht_a b"), "servant:///chat/cht_a%20b");
});
