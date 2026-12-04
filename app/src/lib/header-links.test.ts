// A long title and the header's links, in a browser and the Mac app. "#customer-feedback-from-enterprise-onboar"
// ran under "Files" and "Details" on a phone-width page: the stack's own header gives the title the width of the
// screen less 52 points, whatever is on the right.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");

test("the stack's own header lets a long title give way to the header's links", () => {
  assert.match(read("lib/theme.tsx"), /export const webHeaderLayout = \{ headerTitleContainerStyle: \{ flexShrink: 1 \}, headerRightContainerStyle: \{ flexBasis: "auto", flexShrink: 0 \} \} as const;/);
  assert.match(read("app/_layout.tsx"), /\.\.\.\(Platform\.OS === "web" \? webHeaderLayout : \{\}\)/);
});
