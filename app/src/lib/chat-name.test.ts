import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shortChatName } from "./chat-name.ts";
import type { Conversation } from "./server.ts";

const person = (id: string, name: string) => ({ id, name }) as NonNullable<Conversation["members"]>[number];
const dm = (names: string[], title = names.join(", ")) => ({ kind: "dm" as const, title, members: [person("me", "Pat Tester"), ...names.map((n, i) => person(`u${i}`, n))] });

test("a group chat with many people shows two names and +N", () => {
  assert.equal(shortChatName(dm(["Ana Ruiz", "Jo Park", "Sam Lee", "Kim Diaz", "Lee Chen", "Max Fox"]), "me"), "Ana Ruiz, Jo Park +4");
  assert.equal(shortChatName(dm(["Ana Ruiz", "Jo Park", "Sam Lee", "Kim Diaz"]), "me"), "Ana Ruiz, Jo Park +2");
});

test("one-to-one chats, small groups and channels keep their full title", () => {
  assert.equal(shortChatName(dm(["Ana Ruiz"]), "me"), "Ana Ruiz");
  assert.equal(shortChatName(dm(["Ana Ruiz", "Jo Park", "Sam Lee"]), "me"), "Ana Ruiz, Jo Park, Sam Lee");
  assert.equal(shortChatName({ kind: "channel", title: "general", members: dm(["a", "b", "c", "d", "e"]).members }, "me"), "general");
  assert.equal(shortChatName({ kind: "dm", title: "Agent", agentDm: true, members: dm(["a", "b", "c", "d"]).members }, "me"), "Agent");
  assert.equal(shortChatName({ kind: "dm", title: "Ana Ruiz, Jo Park, Sam Lee, Kim Diaz" }, "me"), "Ana Ruiz, Jo Park, Sam Lee, Kim Diaz");
});

test("the sidebar row shows the short name and still speaks every name", () => {
  const source = readFileSync(new URL("../components/Sidebar.tsx", import.meta.url), "utf8");
  assert.match(source, /shortChatName\(c, account\?\.user\.id\)/);
  assert.match(source, /accessibilityLabel=\{`\$\{c\.kind === "channel" \? "#" : ""\}\$\{c\.title\}/);
});
