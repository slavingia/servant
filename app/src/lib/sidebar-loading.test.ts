// While the conversations are on their way, the sidebar draws nothing below the rows that hold the channels' place.
//
// Nobody knows yet how many channels there are. "Browse channels" and the messages section used to be drawn under three
// placeholder rows, and moved down the moment the channels came in: by a row for every channel past the third, and
// out of sight in a team with many. Now they are drawn with the channels, where they will stay. The launch screen
// (public/index.html) ends at those three rows as well, so the sidebar is the same picture until the list is in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const app = path.join(import.meta.dirname, "..", "..");
const sidebar = fs.readFileSync(path.join(app, "src/components/Sidebar.tsx"), "utf8");
const section = (title: string) => {
  const from = sidebar.indexOf(`<Section title="${title}"`);
  return sidebar.slice(from, sidebar.indexOf("</Section>", from));
};

test("the sidebar is loading until the conversations, or the news that they could not be had, arrive", () => {
  assert.match(sidebar, /\n  const loading = conversations === null && !error;\n/);
});

test("the rows that hold the channels' place are the last thing drawn", () => {
  const channels = section("Channels");
  assert.match(channels, /\{loading \? <SidebarRowsSkeleton label="Loading channels" \/> : channels\.map\(/);
  assert.match(channels, /\{loading \? null : <NavItem quiet icon="plus" label="Browse channels" /, "Browse channels comes with the channels");
  assert.doesNotMatch(channels, /\n\s*<NavItem quiet icon="plus" label="Browse channels"/, "and is not drawn under the placeholder rows");
  // An archived channel is counted from the conversations, so its row is not there before them either.
  assert.match(sidebar, /const archivedCount = \(conversations \?\? \[\]\)\.filter\(c => c\.archived\)\.length;/);
  assert.match(channels, /\{archivedCount \? <NavItem quiet icon="archive" label="Archived"/);
});

test("direct messages wait for the channels above them; with channels off they hold the place themselves", () => {
  assert.match(sidebar, /\{features\.directMessages && !\(loading && features\.channels\) \? <Section title="Direct messages"/);
  const dms = section("Direct messages");
  assert.match(dms, /\{loading \? <SidebarRowsSkeleton label="Loading messages" \/> : dms\.map\(/);
  assert.match(dms, /\{!dms\.length && !loading \? <NavItem quiet icon="plus" label="New message"/);
});

test("the chats hold three rows until the list is in, and then say when there are none", () => {
  const chats = section("Chats");
  assert.match(chats, /: <SidebarRowsSkeleton label="Loading chats" glyph=\{false\} \/>\}/);
  assert.match(chats, /\{chats && !chats\.shown\.length && !chats\.more \? <Text/);
});

test("the launch screen ends at the same three rows", () => {
  assert.match(fs.readFileSync(path.join(app, "src/components/HomeSkeleton.tsx"), "utf8"), /export function SidebarRowsSkeleton\(\{ label, count = 3, glyph = true \}/);
  const page = fs.readFileSync(path.join(app, "public/index.html"), "utf8");
  const places = page.match(/<div class="places">([\s\S]*?)<\/div>\s*<div class="foot">/)![1]!;
  const groups = places.split('<b class="section"></b>').map(group => (group.match(/<div class="r">/g) ?? []).length);
  assert.equal(groups.length, 3, "New chat and Search, Projects, and the chats");
  assert.equal(groups.at(-1), 3);
});
