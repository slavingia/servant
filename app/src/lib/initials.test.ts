// An avatar's letters, for every kind of name a person can have. Before this, "🦊 Fox" drew "�F": the first UTF-16
// unit of each word, which is half of an emoji.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { initials } from "./initials.ts";

test("two words give two capital letters, and a small avatar asks for one", () => {
  assert.equal(initials("Ana Ruiz"), "AR");
  assert.equal(initials("Ana Ruiz", 1), "A");
  assert.equal(initials("dana"), "D");
  assert.equal(initials("J"), "J");
  assert.equal(initials("Christopher Alexander Montgomery III"), "CA");
  assert.equal(initials("  Sam   Lee "), "SL");
});

test("an emoji before the name is skipped, never cut in half", () => {
  assert.equal(initials("🦊 Fox"), "F");
  assert.equal(initials("👩🏽‍💻 Priya"), "P");
  assert.equal(initials("Fox 🦊"), "F");
  assert.equal(initials("🦊Fox"), "F");
});

test("letters keep their accents and other scripts keep their own letters", () => {
  assert.equal(initials("Đặng Thị Ngọc Hân"), "ĐT");
  assert.equal(initials("Seán O'Brien-Ó Súilleabháin"), "SO");
  assert.equal(initials("ólafur darri"), "ÓD");
  assert.equal(initials("Éric Roy"), "ÉR");
  assert.equal(initials("王秀英"), "王");
  assert.equal(initials("نور الهدى"), "نا");
  assert.equal(initials("(Acting) Director"), "AD");
  assert.equal(initials("bartholomew.fitzgerald@northwind-industries-holdings.example.com"), "B");
});

test("a name with no letter shows its first character whole, and an empty one shows nothing", () => {
  assert.equal(initials("🦊"), "🦊");
  assert.equal(initials("🦊🦊 🦊"), "🦊");
  assert.equal(initials(" — "), "—");
  assert.equal(initials(""), "");
  assert.equal(initials("   "), "");
});

test("no name gives half a character", () => {
  for (const name of ["🦊 Fox", "👩🏽‍💻 Priya", "🦊", "👩🏽‍💻", "𝒜lice 𝐵ob", "🇺🇸 Team", "😀😀"]) {
    assert.ok(initials(name).isWellFormed(), name);
    assert.ok(initials(name, 1).isWellFormed(), name);
  }
});

test("avatars and the server's mark use it", () => {
  const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
  assert.match(read("components/Messaging.tsx"), /initials\(name, small \? 1 : 2\)/);
  assert.match(read("components/ServerSwitcher.tsx"), /initials\(account\.serverName, 1\) \|\| "S"/);
  for (const file of ["components/Messaging.tsx", "components/ServerSwitcher.tsx"]) assert.doesNotMatch(read(file), /\[0\]!?\.toUpperCase\(\)|\.slice\(0, 1\)\.toUpperCase\(\)/, file);
});
