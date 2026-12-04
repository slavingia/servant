// A busy button keeps its size (docs/design-system.md, "Buttons").
//
// The spinner used to take the place of the words. A button as wide as its words ("Allow once" beside "Grant" and
// "Decline", "Complete" beside "Edit", "Cancel" beside "Open on X") became as narrow as the spinner the moment it
// was pressed, and every button after it in the row moved; one whose words took two lines on a narrow phone became
// shorter as well. Now the words stay where they are, unseen, and the spinner is laid over them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const button = fs.readFileSync(path.join(import.meta.dirname, "..", "components/Button.tsx"), "utf8");
const drawn = button.slice(button.indexOf("export function Button("), button.indexOf("export const ICON_TARGET"));

test("the words stay in a busy button and the spinner is laid over them", () => {
  assert.doesNotMatch(drawn, /\{busy \? \(\s*<ActivityIndicator/, "the spinner does not take the place of the words");
  assert.match(drawn, /<View style=\{\[styles\.words, busy && styles\.unseen\]\}>\s*<Text style=\{\[styles\.label,[^\n]*\{label\}<\/Text>/, "the words are always drawn");
  assert.match(drawn, /\{busy \? <View style=\{styles\.over\}><ActivityIndicator [^\n]*\/><\/View> : null\}/);
  assert.match(button, /\n  unseen: \{ opacity: 0 \},/, "unseen, but still taking their room");
  assert.match(button, /\n  over: \{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" \},/, "the spinner takes no room of its own");
});

test("a busy button still says its words and that it is busy to a screen reader", () => {
  assert.match(drawn, /accessibilityLabel=\{accessibilityLabel \?\? label\}/);
  assert.match(drawn, /accessibilityState=\{\{ disabled: !!off, busy: !!busy \}\}/);
});
