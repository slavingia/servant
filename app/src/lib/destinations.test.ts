// One list of places (information architecture). You and search each kept their own, so one place had
// two names ("Saved" and "Saved messages"), search could not find To-dos, Recordings or Text shortcuts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DESTINATIONS, destinationGroups, reachable } from "./destinations.ts";
import { ALL_FEATURES, withDeepWork } from "./features.ts";
import { omnibarShortcuts } from "./omnibar.ts";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
const everyone = { features: ALL_FEATURES, owner: true };
const member = { features: ALL_FEATURES, owner: false };
const labels = (viewer = everyone) => destinationGroups(viewer).map(entry => [entry.title, entry.places.map(place => place.label)]);

test("every place has one name, its own icon and its own address", () => {
  for (const key of ["id", "label", "icon", "path"] as const) assert.equal(new Set(DESTINATIONS.map(place => place[key])).size, DESTINATIONS.length, `no two places share a ${key}`);
  const icons = read("components/AppIcon.tsx");
  for (const place of DESTINATIONS) assert.match(icons, new RegExp(`\\n  ${place.icon}: "`), `${place.icon} is in the shared icon set`);
});

test("You lists every place that is not a tab, in three groups", () => {
  assert.deepEqual(labels(), [
    ["Conversations", ["Cases"]],
    ["Your work", ["Log", "Saved", "Notetaker", "Archived"]],
    ["Team", ["People", "Entitlements", "Connections", "Access tokens", "Invite people", "Documents", "Agent usage"]],
  ]);
  assert.deepEqual(labels(member), [
    ["Conversations", ["Cases"]],
    ["Your work", ["Log", "Saved", "Notetaker", "Archived"]],
    ["Team", ["People", "Entitlements", "Connections", "Access tokens", "Documents", "Agent usage"]],
  ], "a member sees no invites");
});

test("a place a server has turned off is not offered anywhere", () => {
  const quiet = { ...everyone, features: { channels: false, directMessages: false, secureInbox: false, people: true, home: false } };
  assert.ok(!destinationGroups(quiet).flatMap(entry => entry.places).some(place => ["Archived", "Cases"].includes(place.label)));
  // Deep work hides People (and its invite), not just the talk places.
  const deep = { ...everyone, features: withDeepWork(ALL_FEATURES, true) };
  assert.ok(!destinationGroups(deep).flatMap(entry => entry.places).some(place => ["People", "Invite people"].includes(place.label)));
  const noCases = { ...everyone, features: { ...ALL_FEATURES, secureInbox: false } };
  assert.ok(!destinationGroups(noCases).some(entry => entry.title === "Conversations"), "and a group with nothing in it is left out");
  assert.equal(reachable(DESTINATIONS.find(place => place.id === "archive")!, { ...everyone, features: { ...ALL_FEATURES, channels: false, home: false } }), true, "the archive needs channels or direct messages");
});

test("search finds every place by its name", () => {
  for (const place of DESTINATIONS) {
    // A server with everything, social media included (it is the one place that is off until it is set up).
    const found = omnibarShortcuts(place.label, true, { ...ALL_FEATURES, social: true }, true);
    assert.ok(found.some(item => item.path === place.path), `"${place.label}" finds ${place.path}`);
  }
  assert.ok(omnibarShortcuts("to-dos", false, ALL_FEATURES, false).some(item => item.path === "/todos"), "To-dos was not in search at all; the Log is still found by its old name");
  assert.ok(omnibarShortcuts("log", false, ALL_FEATURES, false).some(item => item.path === "/todos"));
  assert.ok(omnibarShortcuts("shortcuts", false, ALL_FEATURES, false).some(item => item.path === "/documents"));
});

test("You draws the list, and the sidebar has only what every day needs", () => {
  const sidebar = read("components/Sidebar.tsx"), you = read("app/(tabs)/you.tsx");
  assert.match(you, /destinationGroups\(\{/);
  assert.doesNotMatch(you, /<Row label="(Saved messages|Saved|To-dos|Log|Surveys|People|Recordings|Notetaker|Cases|Text shortcuts|Wiki|Documents)"/, "no place is written into You by hand");
  assert.deepEqual([...sidebar.matchAll(/<NavItem icon="\w+" label="([^"]+)"/g)].map(match => match[1]), ["New chat", "People"]);
  assert.deepEqual([...sidebar.matchAll(/<Section title="([^"]+)"/g)].map(match => match[1]), ["Projects", "Chats", "Channels", "Direct messages"]);
  assert.match(sidebar, /\{features\.channels \? <Section title="Channels"/, "channels only where a server has them");
});
