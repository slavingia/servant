// No hairline under the filter tabs at the top of Home, Chats, Agent and People: the selected pill already marks
// where the header ends, and the list starts on white. People never had one; the other three now match it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const style = (file: string, key: string) => {
  const line = fs.readFileSync(path.join(root, file), "utf8").split("\n").find(l => l.startsWith(`  ${key}: {`));
  assert.ok(line, `${file} has a ${key} style`);
  return line;
};

const HEADERS: [string, string][] = [
  ["components/ChannelList.tsx", "filters"],
  ["app/(tabs)/messages.tsx", "filters"],
  ["components/ChatList.tsx", "filters"],
  ["components/ChatList.tsx", "markAll"],
  ["app/(tabs)/members.tsx", "sorts"],
];

test("the tab headers have no divider under them", () => {
  for (const [file, key] of HEADERS) assert.doesNotMatch(style(file, key), /border(Bottom)?Width/, `${file} ${key}`);
});

test("People's sort options are the same pills as the filters on the other tabs, with no stray label", () => {
  const pill = (file: string, key: string) => style(file, key).replace(/^\s*\w+: /, "");
  assert.equal(pill("app/(tabs)/members.tsx", "sort"), pill("components/ChannelList.tsx", "filter").replace(/, flexDirection: "row", alignItems: "center", gap: space.xs/, ", justifyContent: \"center\""));
  // People has three pills, so its row wraps on the narrowest phone (text-columns.test.ts). Home's two fit, and its
  // row also holds the Reconnecting note, which must not move to a line of its own.
  assert.equal(pill("app/(tabs)/members.tsx", "sorts").replace('flexWrap: "wrap", ', ""), pill("components/ChannelList.tsx", "filters"));
  assert.doesNotMatch(fs.readFileSync(path.join(root, "app/(tabs)/members.tsx"), "utf8"), /sortLabel/);
});

test("a row of three pills wraps when the screen is narrower than they are", () => {
  // People sorts by Name, Last seen and Org chart; Agent shows Active, the team's chats and Archived. At 320 points
  // the third pill was cut off at the edge, with no way to scroll to it.
  assert.match(style("app/(tabs)/members.tsx", "sorts"), /flexWrap: "wrap"/);
  assert.match(style("components/ChatList.tsx", "filters"), /flexWrap: "wrap"/);
});
