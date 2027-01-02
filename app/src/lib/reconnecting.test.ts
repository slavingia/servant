import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// "Reconnecting…" means a connection that was up has dropped. Before the first connection the app is
// still opening: saying "Reconnecting…" then flashed it under the name in the sidebar on every launch.
test("nothing says Reconnecting while the app is still opening", () => {
  const sidebar = read("../components/Sidebar.tsx");
  assert.match(sidebar, /const here = connected \|\| \(!met && !unreachable && !sessionExpired\);/);
  // A drop that is over within five seconds is not named at all.
  assert.match(sidebar, /const RECONNECTING_AFTER_MS = 5000;/);
  assert.match(sidebar, /if \(here\) return;\n\s+const timer = setTimeout\(\(\) => setAway\(true\), RECONNECTING_AFTER_MS\);/);
  assert.match(sidebar, /\{sessionExpired \|\| away \? <Text [^>]*>\{sessionExpired \? "Session ended" : "Reconnecting…"\}/);
  for (const file of ["../app/(tabs)/members.tsx"]) {
    const source = read(file);
    assert.match(source, /const reconnecting = !connected && \w+ !== null/, file);
  }
});
