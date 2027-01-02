// What a touch on the composer's Send button does. The rules live here, apart from the component, so they can
// be tested: Send goes on touch down, and with nothing typed the same button stops the reply.

/** `downAt` is when the last touch that did something went down, 0 for none; `sentAt` is when the last message left. */
export type SendTouch = { downAt: number; sentAt: number };
export const newSendTouch = (): SendTouch => ({ downAt: 0, sentAt: 0 });

/** How long a press event is taken to belong to the touch before it. */
const SAME_TOUCH = 5000;
/** A press on Stop this soon after a send is a second tap on Send, not a wish to stop. */
const TOO_SOON_TO_STOP = 1000;

/** Finger down. After swipe typing iOS can take the touch away before it lifts, so this is where Send goes. */
export function touchDown(touch: SendTouch, state: { ready: boolean; now: number }): "send" | null {
  // A touch that sends nothing forgets the one before, so a tap that follows is not mistaken for it.
  touch.downAt = state.ready ? state.now : 0;
  return state.ready ? "send" : null;
}

/** Still down after the hold delay. A firm, slow press on Stop still stops the reply: no press event follows
 *  a hold, so this is the only place that touch is heard. */
export function touchHeld(touch: SendTouch, state: { canStop: boolean; now: number }): "stop" | null {
  if (touch.downAt || !state.canStop || state.now - touch.sentAt <= TOO_SOON_TO_STOP) return null;
  // Should a press follow after all, it belongs to this touch and is not a second Stop.
  touch.downAt = state.now;
  return "stop";
}

/** The press itself. It follows every touch (already dealt with above) and is all that VoiceOver or a keyboard
 *  sends. With nothing to send while the agent can be stopped, it stops the reply. */
export function pressed(touch: SendTouch, state: { ready: boolean; canStop: boolean; now: number }): "send" | "stop" | null {
  if (touch.downAt && state.now - touch.downAt < SAME_TOUCH) { touch.downAt = 0; return null; }
  if (state.ready) return "send";
  return state.canStop && state.now - touch.sentAt > TOO_SOON_TO_STOP ? "stop" : null;
}
