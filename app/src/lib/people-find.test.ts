import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { findPeople } from "./people-find.ts";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
const people = ["Pat Tester", "Jo Park", "Ana Ruiz", "Zoë O'Neil", "jo adams"].map((name, i) => ({ id: String(i), name }));
const found = (search?: string) => findPeople(people, search).map(p => p.name);

test("people are A to Z, and typing finds the start of any part of a name", () => {
  assert.deepEqual(found(), ["Ana Ruiz", "jo adams", "Jo Park", "Pat Tester", "Zoë O'Neil"]);
  assert.deepEqual(found("pa"), ["Jo Park", "Pat Tester"]);
  assert.deepEqual(found("jo p"), ["Jo Park"]);
  assert.deepEqual(found("zoe neil"), ["Zoë O'Neil"], "accents and punctuation don't matter");
  assert.deepEqual(found("ark"), []);
});

test("New chat with a person shares it as it is made, before its first message", () => {
  assert.match(read("app/(tabs)/members.tsx"), /pathname: "\/new", params: \{ with: item\.id, name: item\.name \}/);
  assert.match(read("components/NewChat.tsx"), /person \? \{ people: \[person\.id\] \} : \{\}/);
  // The first message waits for this promise (chatMade), so the agent never answers it as a private chat.
  assert.match(read("lib/new-chat.ts"), /\.then\(chat => people\?\.length \? api\.addChatMembers\(account, id, people\) : chat\);/);
});

test("inviting your manager is with what they decide", () => {
  assert.match(read("app/entitlements.tsx"), /role !== "owner" \? <InviteManager \/>/);
});
