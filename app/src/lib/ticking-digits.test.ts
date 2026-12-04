// A clock that changes every second is drawn in digits of one width.
//
// The app's font draws "1" narrower than "0" (39 against 62 hundredths of the type size), so a line with a clock in
// it changed width with every tick: "Expires in 4:59" sits centered under the sign-in code and slid from side to
// side, and "more" after "Works once, for 8:32" moved back and forth. With `tabular-nums` every digit takes the same
// room, as the recording timer and the code boxes already did.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const style = (file: string, name: string) => read(file).match(new RegExp(`\\n  ${name}: \\{([^{}]*)\\}`))?.[1] ?? "";

test("the clocks that tick each second", () => {
  for (const [file, name, drawn] of [
    ["components/ApproveFromPhone.tsx", "expiry", /<Text style=\{styles\.expiry\}>Expires in \{Math\.floor\(seconds \/ 60\)\}:/],
    ["app/link-computer.tsx", "countdown", /style=\{styles\.countdown\}>Works once, for \{countdownText\(made\.expiresAt, now\)\} more</],
    ["components/VoiceRecorder.tsx", "timer", /style=\{styles\.timer\}>\{clockText\(engine\.elapsedMs\)\}</],
  ] as const) {
    assert.match(read(file), drawn, `${file} still draws its clock with styles.${name}`);
    assert.match(style(file, name), /fontVariant: \["tabular-nums"\]/, `${file} ${name}`);
  }
});

test("no other screen draws minutes and seconds", () => {
  // A new clock belongs in the list above. These are the three ways one is written today.
  const clocks: string[] = [];
  for (const file of fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".tsx")).map(file => file.split(path.sep).join("/"))) {
    if (/\bclockText\(|\bcountdownText\(|padStart\(2, "0"\)/.test(read(file))) clocks.push(file);
  }
  assert.deepEqual(clocks.sort(), ["app/link-computer.tsx", "components/ApproveFromPhone.tsx", "components/VoiceRecorder.tsx"]);
});
