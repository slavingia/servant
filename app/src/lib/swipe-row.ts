// How a swipeable row moves and where it comes to rest. These run on the interface thread while a finger is
// down (components/SwipeChannelRow.tsx), so they are plain arithmetic with nothing from outside.

/** How long the row takes to slide open or shut once let go. */
export const SETTLE_MS = 180;

/**
 * How the row moves in that time: quickly at first, then slowing to rest (a strong ease-out, as the control points
 * of a cubic bezier). A row let go mid-swipe was already moving; the usual curve starts from a standstill, so the
 * row seemed to stop under the finger and set off again.
 */
export const SETTLE_CURVE = [0.23, 1, 0.32, 1] as const;

/** Where the row sits while dragged: never right of closed, never left of fully open. */
export function swipePosition(from: number, dragged: number, width: number) {
  "worklet";
  return Math.max(-width, Math.min(0, from + dragged));
}

/**
 * Let go at `position` (0 is closed, -width is open) moving at `velocity` points a second: does the row open?
 * A flick left opens it and a flick right closes it; otherwise it opens when dragged past a third of the way.
 */
export function swipeReveals(position: number, velocity: number, width: number) {
  "worklet";
  return velocity < -400 || (velocity <= 400 && position < -width / 3);
}
