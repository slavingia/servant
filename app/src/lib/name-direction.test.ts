// A name written right to left (Arabic, Hebrew) in a list of people or conversations.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");

test("a name in a list reads from the left, beside its avatar, in any script", () => {
  // "نور الهدى" made its own line right-to-left: in a browser the name sat at the far edge of the row.
  assert.match(read("lib/theme.tsx"), /export const nameDirection = \{ writingDirection: "ltr" \} as const;/);
  const style = (file: string, name: string) => read(file).match(new RegExp(`\\b${name}: \\{([^{}]*)\\}`))?.[1] ?? "";
  for (const [file, name] of [
    ["components/Messaging.tsx", "rowTitle"], ["components/Messaging.tsx", "preview"],   // Home, Chats, the sidebar
    ["app/(tabs)/members.tsx", "name"], ["app/new-message.tsx", "name"], ["app/channel-info.tsx", "personName"],
    ["components/PeopleSheet.tsx", "name"], ["components/ForwardSheet.tsx", "rowText"], ["components/Omnibar.tsx", "resultTitle"],
  ] as const) assert.match(style(file, name), /\.\.\.nameDirection\b/, `${file} ${name}`);
  // A message keeps the direction it was written in.
  assert.doesNotMatch(read("components/MessageText.tsx"), /nameDirection|writingDirection/);
});
