// Home's projects are in place from the list's first frame.
//
// The projects sit above the channels and are asked for separately. Home drew its list as soon as the conversations
// arrived; the projects, or the line "No projects", landed above the channels a moment later and moved every row
// down (34 points on a phone with none; a row for each project otherwise), under a finger about to press one. In
// the sidebar the same answer moved Channels and Chats down by a row. Now Home waits for the first word on the
// projects, and the sidebar holds one row for them, as the launch screen draws it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createFirstAnswers } from "./first-answers.ts";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");

test("the first word is the answer, a failure, or the wait running out", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let changes = 0;
  const answers = createFirstAnswers(3000, () => { changes += 1; });
  assert.equal(answers.has("ana"), false, "nothing asked yet");

  answers.asked("ana");
  t.mock.timers.tick(2999);
  assert.equal(answers.has("ana"), false, "still waiting");
  answers.settle("ana");
  assert.equal(answers.has("ana"), true);
  assert.equal(changes, 1);
  t.mock.timers.tick(5000);
  answers.settle("ana");
  answers.asked("ana");
  t.mock.timers.tick(5000);
  assert.equal(changes, 1, "told once: not again by the timer, a second answer or a second asking");

  answers.asked("ben");
  answers.asked("ben");
  assert.equal(answers.has("ben"), false, "one person's answer is not another's");
  t.mock.timers.tick(3000);
  assert.equal(answers.has("ben"), true, "a question nobody answers holds the list for three seconds, no longer");
  assert.equal(changes, 2);
});

test("the projects store says when the first word on them is in", () => {
  const store = read("lib/projects-store.ts");
  assert.match(store, /export const PROJECTS_WAIT_MS = 3000;/);
  assert.match(store, /const firstAnswers = createFirstAnswers\(PROJECTS_WAIT_MS, \(\) => listeners\.forEach\(l => l\(\)\)\);/);
  const refresh = store.slice(store.indexOf("export function refreshProjects"), store.indexOf("export function rememberProject"));
  assert.match(refresh, /firstAnswers\.asked\(who\);\s*const request = api\.projects\(account\)/, "the wait starts as the question leaves");
  assert.match(refresh, /cache\.set\(who, loaded\);\s*firstAnswers\.settle\(who\);\s*keep\(who, loaded\);\s*if \(activeWho === who\) show\(who, loaded\);/, "the answer");
  assert.match(refresh, /\.catch\(\(\) => \{ firstAnswers\.settle\(who\); \}\)/, "a failure is an answer too");
  assert.match(store, /export function useProjectsAnswered\(\): boolean \{[\s\S]*?const read = \(\) => !who \|\| firstAnswers\.has\(who\) \|\| savedProjects\.get\(\) !== null;\s*return useSyncExternalStore\(subscribe, read, read\);/);
});

test("Home draws its list once the conversations and the first word on the projects are in", () => {
  const home = read("components/ChannelList.tsx");
  assert.match(home, /const projectsAnswered = useProjectsAnswered\(\);/);
  assert.match(home, /const ready = conversations !== null && \(archived \|\| projectsAnswered\);/, "the archive has no projects to wait for");
  assert.match(home, /\} else if \(ready\) \{\s*\/\/ Projects first/);
  assert.doesNotMatch(home, /\} else if \(conversations !== null\) \{/);
  // Until then it keeps the shape the launch screen drew; an error on the first load still shows with Try again.
  assert.match(home, /ListEmptyComponent=\{!ready \?\s*conversations === null && error \? <View style=\{styles\.empty\}>/);
  assert.match(home, /archived \? <SkeletonRows label="Loading conversations" avatar=\{false\} \/> : <HomeListSkeleton label="Loading conversations" \/> :/);
});

test("the sidebar holds one row for the projects, as the launch screen draws it", () => {
  const sidebar = read("components/Sidebar.tsx");
  assert.match(sidebar, /const projectsAnswered = useProjectsAnswered\(\);/);
  assert.match(sidebar, /\{!projectsAnswered \? <SidebarRowsSkeleton label="Loading projects" count=\{1\} \/> : null\}\s*\{pickable\(projects\)\.map\(/);
  // The page's launch screen: New chat and Search, then a section with one row (Projects), then one with three (Chats).
  const page = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "public/index.html"), "utf8");
  const places = page.match(/<div class="places">([\s\S]*?)<\/div>\s*<div class="foot">/)![1]!;
  const groups = places.split('<b class="section"></b>').map(group => (group.match(/<div class="r">/g) ?? []).length);
  assert.deepEqual(groups, [2, 1, 3]);
});
