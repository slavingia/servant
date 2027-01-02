// The Send button's rules (send-press.ts). Each test walks one gesture the way the component reports it:
// touch down, an optional hold, then the press event that follows a completed touch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newSendTouch, pressed, touchDown, touchHeld } from "./send-press.ts";

test("Send goes the moment it is touched, once, whether or not the agent is replying", () => {
  const touch = newSendTouch();
  assert.equal(touchDown(touch, { ready: true, now: 1_000 }), "send");
  assert.equal(touchHeld(touch, { canStop: true, now: 1_400 }), null, "a slow press on Send is only a send");
  assert.equal(pressed(touch, { ready: false, canStop: true, now: 1_480 }), null, "the press that follows the touch is the same send");
  // iOS took the touch away after swipe typing: there is no press at all, and it was still sent.
  assert.equal(touchDown(newSendTouch(), { ready: true, now: 1_000 }), "send");
});

test("VoiceOver and a keyboard only press: that sends", () => {
  assert.equal(pressed(newSendTouch(), { ready: true, canStop: false, now: 9_000 }), "send");
  assert.equal(pressed(newSendTouch(), { ready: false, canStop: false, now: 9_000 }), null, "nothing typed, nothing to stop");
});

test("with nothing typed while the agent works, the button stops it", () => {
  const touch = newSendTouch();
  assert.equal(touchDown(touch, { ready: false, now: 5_000 }), null);
  assert.equal(pressed(touch, { ready: false, canStop: true, now: 5_100 }), "stop");
  assert.equal(pressed(newSendTouch(), { ready: false, canStop: false, now: 5_100 }), null, "a reply that can't be stopped");
});

test("a second tap on Send never stops the reply the first one started", () => {
  const touch = newSendTouch();
  assert.equal(touchDown(touch, { ready: true, now: 1_000 }), "send");
  touch.sentAt = 1_000;
  assert.equal(pressed(touch, { ready: false, canStop: false, now: 1_080 }), null);
  // 150 ms later the box is empty and the button already shows Stop.
  assert.equal(touchDown(touch, { ready: false, now: 1_150 }), null);
  assert.equal(pressed(touch, { ready: false, canStop: true, now: 1_230 }), null, "too soon after a send to mean Stop");
  // A deliberate tap later does stop it.
  touchDown(touch, { ready: false, now: 2_400 });
  assert.equal(pressed(touch, { ready: false, canStop: true, now: 2_480 }), "stop");
});

test("a firm, slow press on Stop still stops the reply, once", () => {
  // Held past the hold delay, the touch gets no press event: the hold itself has to stop the reply.
  const touch = newSendTouch();
  assert.equal(touchDown(touch, { ready: false, now: 5_000 }), null);
  assert.equal(touchHeld(touch, { canStop: true, now: 5_400 }), "stop");
  assert.equal(touchHeld(touch, { canStop: true, now: 5_400 }), null);
  assert.equal(pressed(touch, { ready: false, canStop: true, now: 5_500 }), null, "a press that follows anyway is the same touch");
  // Nothing to stop, or right after a send (a second touch meant for Send): the hold does nothing.
  assert.equal(touchHeld(newSendTouch(), { canStop: false, now: 5_400 }), null);
  assert.equal(touchHeld({ downAt: 0, sentAt: 4_800 }, { canStop: true, now: 5_400 }), null);
});
