// The size of text someone types.
//
// Safari on an iPhone zooms the page into a field whose text is smaller than 16px the moment the field is pressed,
// and does not zoom back out when the field is left: the person is left on a page that is wider than the screen.
// The app's body text is 15. So in a browser where the pointer is a finger, typed text is 16, and the page stays
// where it is. In the installed apps, and in a browser with a mouse, typed text is the body size, as before.
// Zooming itself is never turned off (the page's viewport line): someone who needs larger text pinches the page.
export const TYPED_MIN_IN_A_TOUCH_BROWSER = 16;

export function typedSize(size: number, touchBrowser: boolean): number {
  return touchBrowser ? Math.max(size, TYPED_MIN_IN_A_TOUCH_BROWSER) : size;
}

/** A browser where the pointer is a finger: asked of the browser itself (`pointer: coarse`), never guessed from its
 *  name or the width of its window. */
export function isTouchBrowser(os: string, matchMedia: ((query: string) => { matches: boolean }) | undefined): boolean {
  return os === "web" && typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}
