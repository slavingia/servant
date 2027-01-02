// A phone has no tab bar: its first screen lists your projects and chats, and every other page has Back to it, also
// when the page was opened from a link and has nothing before it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { waitingChats } from "./sidebar-chats.ts";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

test("no tab bar, and Back on every page but the first", () => {
  const main = read("app/(tabs)/_layout.tsx"), layout = read("app/_layout.tsx");
  assert.doesNotMatch(main, /NativeTabs|TabList/);
  assert.match(main, /headerLeft: \(\) => <WideBack \/>/);
  assert.equal(main.match(/headerShown: false/g)?.length, 1, "only the first screen has a top of its own");
  assert.match(layout, /const phoneBack = Platform\.OS === "ios" \? \{\} : back;/);
  assert.match(layout, /const sidebarScreen = wide \? [^;]* : phoneBack;/);
  assert.match(layout, /const childScreen = wide \? back : phoneBack;/);
  assert.match(layout, /canGoBack \|\| \(paired && !wide && pathname !== "\/reverify"\)/, "iOS too, with nothing before the page");
  assert.match(read("components/WideBack.tsx"), /router\.canGoBack\(\) \? router\.back\(\) : router\.replace\(parentOf\(/);
});

test("the first screen reaches everything the tabs did, and a new chat takes its page's place", () => {
  const home = read("components/PhoneHome.tsx");
  for (const place of ['"/members"', '"/you"', '"/channels"', '"/messages"', '"/chats"', '"/new"', '<Omnibar variant="icon" />']) assert.ok(home.includes(place), place);
  assert.match(read("components/NewChat.tsx"), /draftKey="new-chat" choice=\{choice\} onPick=\{pick\} person=\{person\} onClearPerson=\{clear\} autoFocus replace \/>/);
  assert.match(read("lib/new-chat.ts"), /\(replace \? router\.replace : router\.push\)/);
});

test("a chat started offline is listed until the server has it, newest first", () => {
  const message = (id: string, text: string, createdAt: number, agent = {}) => ({ conversationId: id, text, createdAt, agent }) as never;
  const rows = waitingChats([message("cht_a", "First\nmore", 1), message("cht_b", "", 2, { newChat: { projectId: "example-app" } }), message("cht_c", "Made", 3)], [{ id: "cht_c" } as never], [{ id: "example-app", name: "Example app" }]);
  assert.deepEqual(rows.map(r => [r.id, r.title, r.project?.name]), [["cht_b", "New chat", "Example app"], ["cht_a", "First", undefined]]);
});
