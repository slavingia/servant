// While the chats are on their way, the sidebar draws nothing below the rows that hold their place.
//
// Nobody knows yet how many there are. What was drawn under placeholder rows moved down the moment the list came in.
// The launch screen (public/index.html) ends at those rows as well, so the sidebar is the same picture until then.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const sidebar = fs.readFileSync(path.join(import.meta.dirname, "../components/Sidebar.tsx"), "utf8");
const section = (title: string) => {
  const from = sidebar.indexOf(`<Section title="${title}"`);
  return sidebar.slice(from, sidebar.indexOf("</Section>", from));
};

test("the rows that hold the chats' place are the last thing drawn until they are in", () => {
  const chats = section("Chats");
  assert.match(chats, /\{chats \? chats\.shown\.map\([^]*: <SidebarRowsSkeleton label="Loading chats" glyph=\{false\} \/>\}/);
  assert.match(chats, /\{chats\?\.more \? <NavItem quiet label="Show more"/, "Show more comes with the chats");
  assert.match(chats, /\{chats && !chats\.shown\.length && !chats\.more \? /, "so does the line for someone with none");
});

test("one row holds the first project's place until the first word on the projects is in", () => {
  const projects = section("Projects");
  assert.match(projects, /\{!projectsAnswered \? <SidebarRowsSkeleton label="Loading projects" count=\{1\} \/> : null\}/);
  assert.match(projects, /\{projects && !projects\.list\.length \? <NavItem quiet icon="plus" label="New project"/);
});
