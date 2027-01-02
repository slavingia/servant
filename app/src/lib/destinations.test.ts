// One list of places (information architecture). You and search each kept their own, so one place had
// two names, and search could not find some of them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DESTINATIONS, reachable, settingsPlaces } from "./destinations.ts";
import { omnibarShortcuts } from "./omnibar.ts";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
const everyone = { owner: true }, member = { owner: false };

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

test("only the owner has the places that are the owner's", () => {
  const owners = DESTINATIONS.filter(place => !reachable(place, member));
  assert.deepEqual(owners.map(place => place.id), ["invite"]);
  assert.ok(DESTINATIONS.every(place => reachable(place, everyone)));
});

test("search finds every place by its name", () => {
  for (const place of DESTINATIONS) {
    const found = omnibarShortcuts(place.label, true);
    assert.ok(found.some(item => item.path === place.path), `"${place.label}" finds ${place.path}`);
  }
});

test("Settings draws the list, and the sidebar has only what every day needs", () => {
  const sidebar = read("components/Sidebar.tsx"), you = read("app/(tabs)/you.tsx");
  assert.match(you, /settingsPlaces\(\{ owner \}\)\.map/);
  assert.doesNotMatch(you, /<Row label="(Saved messages|Saved|To-dos|Log|Surveys|People|Recordings|Notetaker|Cases|Text shortcuts|Wiki|Documents)"/, "no old place is written into Settings by hand");
  assert.deepEqual([...sidebar.matchAll(/<NavItem icon="\w+" label="([^"]+)"/g)].map(match => match[1]), ["New chat", "People"]);
  assert.deepEqual([...sidebar.matchAll(/<Section title="([^"]+)"/g)].map(match => match[1]), ["Projects", "Chats"]);
});
