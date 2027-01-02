import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { foundChats, matchesQuery, omnibarShortcuts } from "./omnibar.ts";
import type { Chat } from "./server.ts";

const box = fs.readFileSync(path.join(import.meta.dirname, "../components/Omnibar.tsx"), "utf8");
const chat = (id: string, title: string, updatedAt: number, extra: Partial<Chat> = {}) => ({ id, title, updatedAt, createdAt: 0, ...extra }) as Chat;

test("a search matches every word in any order, and ignores case and outer whitespace", () => {
  assert.equal(matchesQuery("@pat", "Pat Tester"), true);
  assert.equal(matchesQuery(" Refund  form ", "The form for a refund"), true);
  assert.equal(matchesQuery("refund payroll", "The form for a refund"), false);
  assert.equal(matchesQuery("Élodie", "E\u0301LODIE"), true);
});

test("members are never offered the owner's pages", () => {
  assert.equal(omnibarShortcuts("invite", false).some(item => item.id === "invite"), false);
  assert.equal(omnibarShortcuts("invite", true).some(item => item.id === "invite"), true);
});

test("the pages offered before typing are the everyday ones; the rest are found by name", () => {
  assert.deepEqual(omnibarShortcuts("", false).slice(0, 3).map(item => item.id), ["agent", "members", "chats"]);
  assert.equal(omnibarShortcuts("connections", false)[0]?.id, "connections");
  assert.match(box, /\{ title: "Go to", items: pages\.slice\(0, 3\) \}/);
});

test("places that were removed are not offered", () => {
  for (const words of ["surveys", "feedback queue", "agent feed", "loops", "channel", "browse", "direct message"]) assert.deepEqual(omnibarShortcuts(words, true), [], words);
});

const lists = {
  mine: [chat("old", "Refund form", 10), chat("new", "`Fix` the footer", 30), chat("put-away", "Refund email", 90, { archived: true })],
  others: [chat("theirs", "Refund rules", 20, { author: { id: "u2", name: "Jo Park" } } as Partial<Chat>)],
};

test("before anything is typed, search shows your own newest chats", () => {
  assert.deepEqual(foundChats(lists, " ").map(found => found.chat.id), ["new", "old"], "not archived ones, and not other people's");
  assert.equal(foundChats(lists, "")[0]!.title, "Fix the footer");
  assert.equal(foundChats({ mine: Array.from({ length: 20 }, (_, i) => chat(`c${i}`, "x", i)), others: [] }, "").length, 6);
});

test("typing finds your chats and the ones you can open, by name or by who started them, archived ones last", () => {
  assert.deepEqual(foundChats(lists, "refund").map(found => [found.chat.id, found.detail]), [["theirs", "Started by Jo Park"], ["old", ""], ["put-away", "Archived"]]);
  assert.deepEqual(foundChats(lists, "jo park").map(found => found.chat.id), ["theirs"]);
  assert.deepEqual(foundChats(lists, "nothing like it"), []);
});

test("search looks through what the app already has: no request leaves with what was typed", () => {
  assert.match(box, /foundChats\(lists, words\)/);
  assert.deepEqual([...box.matchAll(/\bapi\.(\w+)/g)].map(m => m[1]), ["people"]);
  assert.match(box, /matchesQuery\(words, p\.name\)/);
});
