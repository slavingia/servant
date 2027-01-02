import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LIVE_DISCARD_CONFIRM, LIVE_MARGIN, LIVE_MIN_SCALE, LIVE_PANE, liveCommentAsk, liveEditsAsk, liveFixAsk, liveFrame, liveHint, liveMergeConfirm, liveMergeLabel, liveMergeOff, livePollMs, liveSize, liveSizeSwitch, liveSrc, liveStacked, liveStatus } from "./live-preview.ts";
import type { LiveState } from "./server.ts";

const live = (state: LiveState["state"], extra: Partial<LiveState> = {}): LiveState => ({ state, branch: "live/0123456789", workflow: "main", ...extra });

test("each state of the development server has plain words, and only a stopped or failed one offers to start again", () => {
  assert.deepEqual(liveStatus(null), { line: "Opening the preview", busy: true });
  assert.deepEqual(liveStatus(null, "No connection"), { line: "Couldn't reach the preview", detail: "No connection", again: true });
  for (const state of ["preparing", "installing", "starting"] as const) assert.deepEqual(liveStatus(live(state)), { line: "Starting the app", detail: "The first start takes a few minutes. You can keep writing.", busy: true }, state);
  assert.equal(liveStatus(live("starting"), null, { main: true }).detail, "The first start takes a few minutes.", "a project's own preview has nothing to write in");
  assert.deepEqual(liveStatus(live("running", { path: "/l/abc/" })), { line: "Running" });
  assert.equal(liveStatus(live("running")).busy, true, "running, but this person's address is not here yet");
  assert.equal(liveStatus(live("waiting", { error: "2 live previews are already running." })).detail, "2 live previews are already running.");
  assert.equal(liveStatus(live("waiting")).again, undefined, "it starts by itself when there is room");
  assert.deepEqual(liveStatus(live("failed", { error: "npm ci failed" })), { line: "The app didn't start", detail: "npm ci failed", again: true, fix: true });
  assert.equal(liveStatus(live("failed", { error: "x" }), null, { main: true }).fix, undefined, "main's own copy is not this chat's to fix");
  assert.deepEqual(liveStatus(live("stopped", { stoppedFor: "idle", idleMinutes: 20 })), { line: "Stopped after 20 minutes without use", detail: "Your changes are kept.", again: true }, "the server's own number");
  assert.equal(liveStatus(live("stopped", { stoppedFor: "idle" })).line, "Stopped after a while without use", "a server that doesn't say");
  assert.equal(liveStatus(live("stopped", { stoppedFor: "room" })).line, "Stopped to make room for another preview");
  assert.equal(liveStatus(live("stopped")).line, "The preview is stopped");
  assert.equal(liveStatus(live("merging")).busy, true);
  assert.deepEqual(liveStatus(live("merged")), { line: "Merged" });
  assert.deepEqual(liveStatus(live("discarded")), { line: "Discarded" });
  for (const line of ["preparing", "installing", "starting", "waiting", "failed", "stopped", "merging", "merged", "discarded"].map(s => liveStatus(live(s as LiveState["state"])).line)) assert.doesNotMatch(line, /\.$/, line);
});

test("the panel asks often while the app starts, seldom once it runs, and not at all when the chat is finished with", () => {
  assert.equal(livePollMs(undefined), 2000);
  assert.equal(livePollMs("installing"), 2000);
  assert.equal(livePollMs("stopped"), 2000);
  assert.equal(livePollMs("running"), 15000);
  assert.equal(livePollMs("running", true), 15000);
  assert.equal(livePollMs("running", false), 5000, "sooner while the agent's first change is being waited for");
  assert.equal(livePollMs("merged"), 0);
  assert.equal(livePollMs("discarded"), 0);
});

test("the frame's address is the server's public one when it has one, else this server and the path", () => {
  assert.equal(liveSrc("https://team.example.gov/", { path: "/l/abc/", url: "/l/abc/" }), "https://team.example.gov/l/abc/");
  assert.equal(liveSrc("http://127.0.0.1:8787", { path: "/l/abc/", url: "https://team.example.gov/l/abc/" }, "/refund-status?persona=sample"), "https://team.example.gov/l/abc/refund-status?persona=sample");
  assert.equal(liveSrc("https://team.example.gov", { path: "/l/abc/" }, "notices"), "https://team.example.gov/l/abc/notices");
  assert.equal(liveSrc("https://team.example.gov", {}), null);
});

const shown = (f: ReturnType<typeof liveFrame>) => [f.width, f.height];
test("the app is a true phone drawn to fit, never under 80%, and made shorter only after that", () => {
  const panel = (width: number, height: number, options = {}) => liveFrame({ width, height }, "phone", options);
  const at = LIVE_MARGIN * 2;
  assert.deepEqual(panel(LIVE_PANE, 1000), { width: 390, height: 844, page: { width: 390, height: 844 }, scale: 1, fill: false }, "never drawn larger than life");
  // The window sizes the design was drawn for: the room is what is left under a 52-point header and the 52-point toolbar.
  const desktop = panel(LIVE_PANE, 824 + at);
  assert.deepEqual([shown(desktop), desktop.page], [[381, 824], { width: 390, height: 844 }], "1440 by 900: the whole phone");
  const laptop = panel(LIVE_PANE, 574 + at);
  assert.equal(laptop.scale, LIVE_MIN_SCALE);
  assert.deepEqual([shown(laptop), laptop.page], [[312, 574], { width: 390, height: 718 }], "1366 by 650: 85% of its height");
  const small = panel(LIVE_PANE, 692 + at);
  assert.deepEqual([shown(small), small.page], [[320, 692], { width: 390, height: 844 }], "1024 by 768");
  assert.deepEqual(shown(panel(820, 776 + at)), [359, 776], "820 by 900");
  const phone = panel(390, 744, { stacked: true });
  assert.deepEqual(phone, { width: 390, height: 744, page: { width: 390, height: 744 }, scale: 1, fill: true }, "a phone: no outline, no margin");
  // A panel squeezed by a small window: the app's window is narrower, and nothing hangs over the edge.
  const narrow = panel(320, 700);
  assert.deepEqual([narrow.width, narrow.page.width, narrow.scale], [296, 370, 0.8]);
  for (const [w, h] of [[320, 200], [360, 500], [480, 305], [700, 420], [1000, 2000]] as const) {
    const f = panel(w, h);
    assert.ok(f.width <= w - at && f.height <= h - at, `${w} by ${h} fits: ${shown(f)}`);
    assert.ok(Math.abs(f.page.width * f.scale - f.width) < 1 && Math.abs(f.page.height * f.scale - f.height) < 1, "the app fills exactly what is drawn");
  }
});

test("a website fills the panel, up to a wide laptop's width, and the switch says where it goes", () => {
  assert.equal(liveSize(null, null), "phone");
  assert.equal(liveSize(null, { frame: "desktop" }), "desktop");
  assert.equal(liveSize("phone", { frame: "desktop" }), "phone");
  assert.equal(liveSize("desktop", {}), "desktop");
  assert.deepEqual([liveSizeSwitch("phone"), liveSizeSwitch("desktop")], [{ to: "desktop", label: "Full width" }, { to: "phone", label: "Phone size" }]);
  assert.deepEqual(liveFrame({ width: 1180, height: 700 }, "desktop"), { width: 1180, height: 700, page: { width: 1180, height: 700 }, scale: 1, fill: true });
  assert.deepEqual(shown(liveFrame({ width: 2400, height: 1300 }, "desktop")), [1440, 1300]);
  assert.deepEqual(shown(liveFrame({ width: 358, height: 610 }, "desktop", { stacked: true })), [358, 610]);
});

test("what clicking does is said in one line, and nothing is said while the app is simply used", () => {
  assert.equal(liveHint("use"), null);
  assert.equal(liveHint("comment"), "Click anything to comment on it. Esc to stop");
  assert.equal(liveHint("edit"), "Click words to change them. Esc to stop");
  for (const mode of ["comment", "edit"] as const) assert.doesNotMatch(liveHint(mode, { touch: true })!, /Click|Esc/, "a finger has neither");
});

test("one toolbar: no hint row, path field or row of buttons under the app", () => {
  const panel = fs.readFileSync(path.join(import.meta.dirname, "../components/LivePreview.tsx"), "utf8");
  assert.match(panel, /\n  bar: \{[^\n]*height: 52,/);
  assert.equal(panel.match(/<TextInput\b/g)?.length, 1, "the address is asked for in its own dialog");
  assert.doesNotMatch(panel, /ModeSegments|hintRow|goRow|styles\.finish/);
  for (const label of ["Reload", "Go to a screen", "Discard changes"]) assert.match(panel, new RegExp(`\\{ label: "${label}"`), `${label} is in the menu`);
});

test("a comment on the live preview says the screen and what was pointed at, and never the preview's address", () => {
  const text = liveCommentAsk({ comment: " Make this green ", spot: { page: "/refund-status", x: 120.4, y: 300.6, w: 390, h: 844, anchor: 'Make a "payment"', role: "button" } });
  assert.equal(text, `Make this green\n\nOn the button "Make a 'payment'", on the screen /refund-status of the live preview.`);
  assert.equal(liveCommentAsk({ comment: "Too much space here", spot: { page: "/", x: 10, y: 20, w: 390, h: 844, anchor: "", role: "" } }),
    "Too much space here\n\nNear the top left, on the first screen of the live preview.");
  const near = (x: number, y: number) => liveCommentAsk({ comment: "Here", spot: { page: "/", x, y, w: 300, h: 900, anchor: "", role: "" } }).split("\n")[2];
  assert.deepEqual([near(150, 450), near(150, 899), near(299, 450)].map(line => line.replace(", on the first screen of the live preview.", "")), ["Near the middle", "Near the bottom", "Near the middle right"]);
  assert.doesNotMatch(text, /https?:|\/l\//);
});

test("edits made on the screen are written out one a line", () => {
  const text = liveEditsAsk({ note: "Shorter is better", changes: { page: "/", edits: [{ from: "Make a payment", to: "Pay now", role: "button" }], styles: [{ words: "You owe $40", role: "heading", css: { "font-size": { from: "16px", to: "18px" }, color: { from: "rgb(0, 0, 0)", to: "#005ea2" } } }] } });
  assert.deepEqual(text.split("\n").slice(0, 5), [
    "Shorter is better", "",
    "I changed these on the first screen in the live preview. Make the same changes in the code:",
    `- Words (button): "Make a payment" → "Pay now"`,
    `- "You owe $40" (heading): text size 16px → 18px, color rgb(0, 0, 0) → #005ea2`,
  ]);
  assert.match(text, /nearest value the app's design system already has/);
  assert.doesNotMatch(text, /screenshots|https?:/);
  assert.match(liveEditsAsk({ changes: { page: "/notices", edits: [{ from: "a", to: "b" }], styles: [] } }), /^I changed these on the screen \/notices in the live preview/);
});

test("Merge is named for what it does in the project, and says so before it starts", () => {
  assert.equal(liveMergeLabel(live("running")), "Merge");
  assert.equal(liveMergeLabel(live("running", { workflow: "pr" })), "Open pull request");
  assert.equal(liveMergeLabel(null), "Merge");
  assert.deepEqual([liveMergeLabel(live("running", { workflow: "pr" }), { short: true }), liveMergeLabel(live("running"), { short: true })], ["Pull request", "Merge"]);
  const main = liveMergeConfirm({ workflow: "main" }, "Example app");
  assert.equal(main.title, "Merge to main?");
  assert.match(main.description, /^Example app's checks run first\. If they pass, everything changed in this chat is pushed to main as one commit/);
  const pr = liveMergeConfirm({ workflow: "pr" }, "Example app");
  assert.deepEqual([pr.title, pr.confirmLabel], ["Open a pull request?", "Open pull request"]);
  assert.match(pr.description, /Nothing is merged/);
  assert.match(liveMergeConfirm({ workflow: "main" }).description, /^the project's checks/);
  assert.match(LIVE_DISCARD_CONFIRM.description, /thrown away.*The conversation stays/);
});

test("while merging the panel says the step", () => {
  assert.deepEqual(liveStatus(live("merging", { step: "Checking: Types" })), { line: "Merging", detail: "Checking: Types. The result is posted in the chat", busy: true });
  assert.equal(liveStatus(live("merging", { workflow: "pr" })).line, "Opening a pull request");
});

test("the button that lands the work stays where it is, and says why it can't be pressed", () => {
  assert.equal(liveMergeOff(live("running", { canMerge: true, changed: true })), null);
  assert.equal(liveMergeOff(live("running", { canMerge: true, changed: false })), "Nothing has changed yet");
  assert.equal(liveMergeOff(live("running", { canMerge: true })), null, "an older server doesn't say; Merge answers for itself");
  assert.equal(liveMergeOff(live("failed", { canMerge: true, changed: true })), null, "an app that won't start can still be landed, as before");
  assert.equal(liveMergeOff(live("running", { canMerge: false, mergeNeeds: "merge", changed: true })), "Merging to main needs merge access to the project");
  assert.equal(liveMergeOff(live("running", { canMerge: false, mergeNeeds: "write", workflow: "pr" })), "Opening a pull request needs write access to the project");
  assert.ok(liveMergeOff(null));
});

test("asking the agent to fix an app that won't start sends what it printed", () => {
  assert.equal(liveFixAsk("  renewal.tsx: Unexpected token, line 41\n"), "The app didn't start. Find out why and fix it. This is what it said:\n\n```\nrenewal.tsx: Unexpected token, line 41\n```");
  assert.equal(liveFixAsk("a ``` b").match(/`{3}/g)?.length, 2, "what it printed can't end the block early");
  assert.equal(liveFixAsk(""), "The app didn't start. Find out why and fix it.");
});

test("an open preview comes back by itself after the server restarts, once, and not after it stopped for lack of use", () => {
  const panel = fs.readFileSync(path.join(import.meta.dirname, "..", "components/LivePreview.tsx"), "utf8");
  assert.match(panel, /if \(next\.state === "stopped" && !next\.stoppedFor && !open && !revived\.current\) \{ revived\.current = true; next = await opening\(\); \}/);
  assert.match(panel, /if \(next\.state === "running"\) revived\.current = false;/);
});

test("the chat and the preview take turns where both don't fit, sidebar counted", () => {
  assert.deepEqual([390, 699, 700, 1176].map(liveStacked), [true, true, false, false]);
  const screen = fs.readFileSync(path.join(import.meta.dirname, "..", "app/chat/[id].tsx"), "utf8");
  assert.match(screen, /const stacked = liveStacked\(winWidth - \(wide \? \(noSidebar \? SIDEBAR_RAIL : SIDEBAR_WIDTH\) : 0\)\);/);
});

test("someone outside the project is told whose app it is, with nothing to press that can't help", () => {
  const shut = liveStatus(null, "That project is no longer available", { shut: true });
  assert.equal(shut.line, "You can't see this app"); assert.match(shut.detail!, /Ask one of the project's owners to add you/); assert.equal(shut.again, undefined);
});

test("the sidebar can be put away and brought back, and search still opens with its keys", () => {
  const sidebar = fs.readFileSync(path.join(import.meta.dirname, "..", "components/Sidebar.tsx"), "utf8");
  assert.match(sidebar, /label="Hide sidebar" onPress=\{\(\) => hideSidebar\(true\)\}/); assert.match(sidebar, /label="Show sidebar" onPress=\{\(\) => hideSidebar\(false\)\}/);
  assert.match(sidebar, /style=\{\[styles\.root, put && styles\.put\]\}/, "hidden, not unmounted");
});
