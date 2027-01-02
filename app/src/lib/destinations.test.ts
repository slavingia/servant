// One list of places (information architecture). You and search each kept their own, so one place had
// two names ("Saved" and "Saved messages"), search could not find To-dos, Recordings or Text shortcuts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DESTINATIONS, reachable, settingsPlaces } from "./destinations.ts";
import { ALL_FEATURES, withDeepWork } from "./features.ts";
import { omnibarShortcuts } from "./omnibar.ts";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
const everyone = { features: ALL_FEATURES, owner: true };
const member = { features: ALL_FEATURES, owner: false };

test("every place has one name, its own icon and its own address", () => {
  for (const key of ["id", "label", "icon", "path"] as const) assert.equal(new Set(DESTINATIONS.map(place => place[key])).size, DESTINATIONS.length, `no two places share a ${key}`);
  const icons = read("components/AppIcon.tsx");
  for (const place of DESTINATIONS) assert.match(icons, new RegExp(`\\n  ${place.icon}: "`), `${place.icon} is in the shared icon set`);
});

test("Settings lists the places that are settings, and nothing else", () => {
  assert.deepEqual(settingsPlaces(everyone).map(place => place.label), ["Entitlements", "Connections", "Access tokens", "Agent usage"]);
  assert.deepEqual(settingsPlaces(member).map(place => place.label), ["Entitlements", "Connections", "Access tokens", "Agent usage"]);
  for (const place of settingsPlaces(everyone)) assert.ok(place.settings, `${place.label} says what it is for`);
});

test("a place a server has turned off is not reachable", () => {
  const find = (id: string) => DESTINATIONS.find(place => place.id === id)!;
  const quiet = { ...everyone, features: { channels: false, directMessages: false, secureInbox: false, people: true, home: false } };
  for (const id of ["archive", "inbox"]) assert.equal(reachable(find(id), quiet), false, id);
  // Deep work hides People (and its invite), not just the talk places.
  for (const id of ["members", "invite"]) assert.equal(reachable(find(id), { ...everyone, features: withDeepWork(ALL_FEATURES, true) }), false, id);
  assert.equal(reachable(find("archive"), { ...everyone, features: { ...ALL_FEATURES, channels: false, home: false } }), true, "the archive needs channels or direct messages");
  assert.equal(reachable(find("invite"), member), false, "a member sees no invites in search");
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

test("Settings draws the list, and the sidebar has only what every day needs", () => {
  const sidebar = read("components/Sidebar.tsx"), you = read("app/(tabs)/you.tsx");
  assert.match(you, /settingsPlaces\(\{ features, owner \}\)\.map/);
  assert.doesNotMatch(you, /<Row label="(Saved messages|Saved|To-dos|Log|Surveys|People|Recordings|Notetaker|Cases|Text shortcuts|Wiki|Documents)"/, "no old place is written into Settings by hand");
  assert.deepEqual([...sidebar.matchAll(/<NavItem icon="\w+" label="([^"]+)"/g)].map(match => match[1]), ["New chat", "People"]);
  assert.deepEqual([...sidebar.matchAll(/<Section title="([^"]+)"/g)].map(match => match[1]), ["Projects", "Chats", "Channels", "Direct messages"]);
  assert.match(sidebar, /\{features\.channels \? <Section title="Channels"/, "channels only where a server has them");
});
