import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { emailLine } from "./person-email.ts";

test("nothing is shown unless the server checks email and sent the address", () => {
  assert.equal(emailLine({ email: "pat@example.gov", emailVerified: true }, false), null);
  assert.equal(emailLine({}, false), null);
});

test("a verified address shows plainly; an unverified or missing one gets the warning, in words", () => {
  assert.deepEqual(emailLine({ email: "pat@example.gov", emailVerified: true }, true), { text: "pat@example.gov", unverified: false, label: "pat@example.gov, verified" });
  assert.deepEqual(emailLine({ email: "pat@example.gov", emailVerified: false }, true), { text: "Not verified · pat@example.gov", unverified: true, label: "pat@example.gov, not verified" });
  assert.deepEqual(emailLine({ email: null }, true), { text: "No work email", unverified: true, label: "No work email added" });
});

test("the state is said before the address, so a long address is cut short and the state is not", () => {
  const line = emailLine({ email: "lee.okafor-hernandez.montgomery@example.gov", emailVerified: false }, true);
  assert.ok(line?.text.startsWith("Not verified"));
});

// The words only help if both places that show the address use them. Guard that wiring: the list row on People and
// the person's page draw the same line, with the icon as the mark (no "!" typed in front) and without turning it red.
test("People and the person's page show the same email line", () => {
  const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, file), "utf8");
  for (const file of ["../app/(tabs)/members.tsx", "../app/person/[id].tsx"]) {
    const source = read(file);
    assert.equal((source.match(/<EmailNote /g) ?? []).length, 1, `${file} draws the one component`);
    assert.doesNotMatch(source, /"! "/, "no exclamation mark typed in as an icon");
  }
  const note = read("../components/EmailNote.tsx");
  assert.match(note, /name="warning"/, "the warning icon is the mark");
  assert.doesNotMatch(note, /emailText: \{[^}]*colors\.red/, "the words stay in the caption color");
});
