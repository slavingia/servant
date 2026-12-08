import test from "node:test";
import assert from "node:assert/strict";
import { LIVE_DISCARD_CONFIRM, liveCommentAsk, liveEditsAsk, liveFrame, liveMergeConfirm, liveMergeLabel, liveMergeNote, livePollMs, liveSize, liveSizeSwitch, liveSrc, liveStatus } from "./live-preview.ts";
import type { LiveState } from "./server.ts";

const live = (state: LiveState["state"], extra: Partial<LiveState> = {}): LiveState => ({ state, branch: "live/0123456789", workflow: "main", ...extra });

test("each state of the development server has plain words, and only a stopped or failed one offers to start again", () => {
  assert.deepEqual(liveStatus(null), { line: "Opening the preview", busy: true });
  assert.deepEqual(liveStatus(null, "No connection"), { line: "Couldn't reach the preview", detail: "No connection", again: true });
  assert.equal(liveStatus(live("preparing")).line, "Making a copy of the app for this chat");
  assert.equal(liveStatus(live("installing")).detail, "This takes a few minutes the first time");
  assert.equal(liveStatus(live("starting")).busy, true);
  assert.deepEqual(liveStatus(live("running", { path: "/l/abc/" })), { line: "Running" });
  assert.equal(liveStatus(live("running")).busy, true, "running, but this person's address is not here yet");
  assert.equal(liveStatus(live("waiting", { error: "2 live previews are already running." })).detail, "2 live previews are already running.");
  assert.equal(liveStatus(live("waiting")).again, undefined, "it starts by itself when there is room");
  assert.deepEqual(liveStatus(live("failed", { error: "npm ci failed" })), { line: "The app didn't start", detail: "npm ci failed", again: true });
  assert.deepEqual(liveStatus(live("stopped", { stoppedFor: "idle" })), { line: "Stopped after 30 minutes without use", detail: "Your changes are kept", again: true });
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
  assert.equal(livePollMs("merged"), 0);
  assert.equal(livePollMs("discarded"), 0);
});

test("the frame's address is the server's public one when it has one, else this server and the path", () => {
  assert.equal(liveSrc("https://team.example.gov/", { path: "/l/abc/", url: "/l/abc/" }), "https://team.example.gov/l/abc/");
  assert.equal(liveSrc("http://127.0.0.1:8787", { path: "/l/abc/", url: "https://team.example.gov/l/abc/" }, "/refund-status?persona=sample"), "https://team.example.gov/l/abc/refund-status?persona=sample");
  assert.equal(liveSrc("https://team.example.gov", { path: "/l/abc/" }, "notices"), "https://team.example.gov/l/abc/notices");
  assert.equal(liveSrc("https://team.example.gov", {}), null);
});

test("the app is shown at phone size, smaller only when the panel is", () => {
  assert.deepEqual(liveFrame({ width: 640, height: 1000 }), { width: 390, height: 844 });
  assert.deepEqual(liveFrame({ width: 358, height: 610 }), { width: 358, height: 610 });
  assert.deepEqual(liveFrame({ width: 100, height: 100 }), { width: 240, height: 320 });
  // The project's own size until someone switches, and the switch names where it goes.
  assert.equal(liveSize(null, null), "phone");
  assert.equal(liveSize(null, { frame: "desktop" }), "desktop");
  assert.equal(liveSize("phone", { frame: "desktop" }), "phone");
  assert.equal(liveSize("desktop", {}), "desktop");
  assert.deepEqual([liveSizeSwitch("phone"), liveSizeSwitch("desktop")], [{ to: "desktop", label: "Full width" }, { to: "phone", label: "Phone size" }]);
  assert.deepEqual(liveFrame({ width: 640, height: 1000 }, "phone"), { width: 390, height: 844 });
  // A website fills the panel, up to a wide laptop's width.
  assert.deepEqual(liveFrame({ width: 1180, height: 700 }, "desktop"), { width: 1180, height: 700 });
  assert.deepEqual(liveFrame({ width: 2400, height: 1300 }, "desktop"), { width: 1440, height: 1300 });
  assert.deepEqual(liveFrame({ width: 358, height: 610 }, "desktop"), { width: 358, height: 610 });
  assert.deepEqual(liveFrame({ width: 100, height: 100 }, "desktop"), { width: 240, height: 320 });
});

test("a comment on the live preview says the screen and what was pointed at, and never the preview's address", () => {
  const text = liveCommentAsk({ comment: " Make this green ", spot: { page: "/refund-status", x: 120.4, y: 300.6, w: 390, h: 844, anchor: 'Make a "payment"', role: "button" } });
  assert.equal(text, `Make this green\n\nThis is about the screen /refund-status in the live preview. I pointed at the button "Make a 'payment'" (120, 301 in a 390×844 window).`);
  assert.equal(liveCommentAsk({ comment: "Too much space here", spot: { page: "/", x: 10, y: 20, w: 390, h: 844, anchor: "", role: "" } }),
    "Too much space here\n\nThis is about the first screen in the live preview. I pointed at (10, 20 in a 390×844 window).");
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
  const main = liveMergeConfirm({ workflow: "main" }, "Example app");
  assert.equal(main.title, "Merge to main?");
  assert.match(main.description, /^Example app's checks run first\. If they pass, everything changed in this chat is pushed to main as one commit/);
  const pr = liveMergeConfirm({ workflow: "pr" }, "Example app");
  assert.deepEqual([pr.title, pr.confirmLabel], ["Open a pull request?", "Open pull request"]);
  assert.match(pr.description, /Nothing is merged/);
  assert.match(liveMergeConfirm({ workflow: "main" }).description, /^the project's checks/);
  assert.match(LIVE_DISCARD_CONFIRM.description, /thrown away.*The conversation stays/);
});

test("while merging the panel says the step; afterwards a note says why Merge is missing or did not finish", () => {
  assert.deepEqual(liveStatus(live("merging", { step: "Checking: Types" })), { line: "Merging", detail: "Checking: Types. The result is posted in the chat", busy: true });
  assert.equal(liveStatus(live("merging", { workflow: "pr" })).line, "Opening a pull request");
  assert.equal(liveMergeNote(null), null);
  assert.equal(liveMergeNote(live("running", { canMerge: true })), null);
  assert.equal(liveMergeNote(live("running", { canMerge: false, mergeNeeds: "merge" })), "Merging to main needs merge access to the project");
  assert.equal(liveMergeNote(live("running", { canMerge: false, mergeNeeds: "write", workflow: "pr" })), "Opening a pull request needs write access to the project");
  assert.equal(liveMergeNote(live("running", { canMerge: true, failed: { step: "Checking: Types", error: "Types did not pass", at: 1 } })), "Merge did not finish. The chat says why");
  assert.equal(liveMergeNote(live("merged", { failed: { step: "x", error: "y", at: 1 } })), null);
});
