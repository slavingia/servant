// What a project's chats share, and who is in it. The app had no screen for any of it for a while: a new project was
// open only to the person who made it, and only someone who could edit projects.json on the server could change that.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { accessWords, detailsSummary, INSTRUCTIONS_MAX, instructionsChanged, peopleToAdd, PROJECT_FILE_MAX } from "./project-details.ts";
import type { Person, ProjectPerson } from "./server.ts";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
const person = (id: string, name: string, more: Partial<ProjectPerson> = {}): ProjectPerson => ({ key: id, id, name, level: "write", owner: false, ...more });
const someone = (id: string, name: string, more = {}) => ({ id, name, ...more }) as Person;

test("who can be added: people with those letters who aren't here yet, never the agent", () => {
  const people = [someone("usr_pat", "Pat Tester"), someone("usr_jo", "Jo Park"), someone("usr_ana", "Ana Ruiz"), someone("agent", "Agent Park", { agent: true })];
  const project = { people: [person("usr_pat", "Pat Tester", { owner: true })] };
  assert.deepEqual(peopleToAdd(people, project, " PARK ").map(p => p.id), ["usr_jo"]);
  assert.deepEqual(peopleToAdd(people, project, "pat"), [], "already here");
  assert.deepEqual(peopleToAdd(people, project, "  "), [], "nothing until something is typed");
  assert.equal(peopleToAdd(people, project, "a", 1).length, 1);
});

test("the words for what someone can do, and for what a project shares", () => {
  assert.equal(accessWords(person("a", "A", { level: "merge", owner: true })), "Owner");
  assert.equal(accessWords(person("a", "A", { level: "read" })), "Can read");
  const people = [person("a", "A")], file = { id: "f", name: "a.md", size: 1 };
  assert.equal(detailsSummary({ files: [], people }, "Example team"), "1 person");
  assert.equal(detailsSummary({ files: [file, file], people: [...people, person("b", "B")] }, "Example team"), "2 files, 2 people");
  assert.equal(detailsSummary({ files: [file], people, everyone: "read" }, "Example team"), "1 file, everyone on Example team");
});

test("a teammate's save while you write is noticed before yours replaces it", () => {
  assert.equal(instructionsChanged("Plain words", "Plain words\n"), false);
  assert.equal(instructionsChanged("Plain words", "Plain words. Short too"), true);
  assert.match(read("components/ProjectDetails.tsx"), /instructionsChanged\(from, value\)\) \{ setFrom\(value\); setError\(/, "the first save says so; the next one replaces it");
});

test("the limits are the server's", () => {
  const server = fs.readFileSync(path.join(import.meta.dirname, "../../../server/projects.mjs"), "utf8");
  assert.match(server, new RegExp(`MAX_NOTES = ${INSTRUCTIONS_MAX};`));
  assert.match(server, /MAX_PROJECT_FILE = 20 \* 1024 \* 1024;/);
  assert.equal(PROJECT_FILE_MAX, 20 * 1024 * 1024);
});

test("a project's page shows them beside its chats, or one press away", () => {
  const page = read("app/project.tsx");
  assert.match(page, /beside \? null : <Pressable testID="project-details"/);
  assert.match(page, /beside \? <View testID="project-beside"[^>]*><ProjectDetails /);
  const details = read("components/ProjectDetails.tsx");
  // Writers change instructions and files; owners change people.
  for (const id of ["project-instructions", "project-add-file"]) assert.match(details, new RegExp(`\\{canWrite \\? <Button testID="${id}"`));
  assert.match(details, /\{canEdit \? <Button testID="project-rename"/);
  assert.match(details, /\{!canEdit \? null : everyone \? <Button testID="project-add-person"/);
});
