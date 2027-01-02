import { test } from "node:test";
import assert from "node:assert/strict";
import { chatLine, chatMark, projectChats, SIDEBAR_CHATS, sidebarChats } from "./sidebar-chats.ts";
import type { Chat } from "./server.ts";

const chat = (id: string, updatedAt: number, more: Partial<Chat> = {}): Chat => ({ id, title: id, createdAt: 1, updatedAt, ...more });
const turn = (status: string) => ({ latestTurn: { id: "t", status } as unknown as Chat["latestTurn"] });
const ids = (chats: Chat[]) => chats.map(c => c.id);

test("the sidebar lists your chats and the ones you were added to, newest first", () => {
  const { shown, more } = sidebarChats([chat("old", 1), chat("new", 5)], [chat("added", 3, { invited: true })]);
  assert.deepEqual(ids(shown), ["new", "added", "old"]); assert.equal(more, false);
});

test("archived chats and chats shared with everyone are one press away, not in the list", () => {
  assert.deepEqual([ids(sidebarChats([chat("a", 2), chat("b", 1, { archived: true })], []).shown), sidebarChats([chat("b", 1, { archived: true })], []).more], [["a"], true]);
  const everyone = sidebarChats([], [chat("shared", 9, { shared: true })]);
  assert.deepEqual([ids(everyone.shown), everyone.more], [[], true]);
});

test("a long list stops at twenty, and the open chat keeps its row", () => {
  const many = Array.from({ length: 30 }, (_, i) => chat(`c${i}`, 100 - i));
  const { shown, more } = sidebarChats(many, [], "c29");
  assert.equal(shown.length, SIDEBAR_CHATS + 1); assert.equal(shown.at(-1)!.id, "c29"); assert.equal(more, true);
  assert.equal(sidebarChats(many, [], "c3").shown.length, SIDEBAR_CHATS, "one already listed is not listed twice");
});

test("a row says one thing: working, then failed, then unread", () => {
  assert.equal(chatMark(chat("a", 1, { unread: 2, ...turn("running") })), "running");
  assert.equal(chatMark(chat("a", 1, turn("queued"))), "running");
  assert.equal(chatMark(chat("a", 1, { unread: 2, ...turn("failed") })), "failed");
  assert.equal(chatMark(chat("a", 1, { unread: 1, ...turn("completed") })), "unread");
  assert.equal(chatMark(chat("a", 1, turn("cancelled"))), null, "you stopped it yourself");
});

test("a project lists your chats in it and the shared ones, and never a private chat an owner could open", () => {
  const here = { projectId: "example-app" };
  const mine = [chat("mine", 4, here), chat("elsewhere", 9), chat("put away", 8, { ...here, archived: true })];
  const others = [chat("with everyone", 5, { ...here, shared: true }), chat("with the project", 3, { ...here, shared: false, projectShared: true }), chat("with me", 6, { ...here, shared: false, invited: true }), chat("private", 7, { ...here, shared: false })];
  assert.deepEqual(ids(projectChats(mine, others, "example-app")), ["with me", "with everyone", "mine", "with the project"]);
});

test("the line under a name says who spoke last", () => {
  const last = (role: "user" | "assistant", text: string, rest?: number | object) => ({ lastMessage: { role, text, ...(typeof rest === "object" ? rest : { attachments: rest }) } as Chat["lastMessage"] });
  assert.equal(chatLine(chat("a", 1)), "");
  assert.equal(chatLine(chat("a", 1, last("user", "Hello"))), "You: Hello");
  assert.equal(chatLine(chat("a", 1, { ...last("user", "Hello"), readOnly: true, author: { id: "usr_jo", name: "Jo Park" } })), "Jo Park: Hello");
  assert.equal(chatLine(chat("a", 1, last("user", "Hello", { by: { id: "usr_ana", name: "Ana Ruiz" } }))), "Ana Ruiz: Hello", "someone else can write in yours");
  assert.equal(chatLine(chat("a", 1, { ...last("user", "Hello", { mine: true }), readOnly: true, author: { id: "usr_jo", name: "Jo Park" } })), "You: Hello", "and you in theirs");
  assert.equal(chatLine(chat("a", 1, last("assistant", "Done"))), "Agent: Done");
  assert.equal(chatLine(chat("a", 1, last("user", "", 2))), "You: 2 attachments");
  assert.equal(chatLine(chat("a", 1, { ...last("user", "Hello"), ...turn("failed") })), "The agent didn't finish");
});
