import { test } from "node:test";
import assert from "node:assert/strict";
import { BRIDGE } from "./preview-bridge.mjs";

test("the bridge only talks to the screen around it, and right-click always comments", () => {
  assert.doesNotMatch(BRIDGE, /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/, "it never calls a server");
  assert.match(BRIDGE, /parent\.postMessage\(s,"\*"\)/);
  assert.match(BRIDGE, /ReactNativeWebView\.postMessage/);
  assert.match(BRIDGE, /e\.key==="Escape"&&mode!=="use"&&!sel\)post\(\{type:"stop"\}\)/, "Esc in the app stops commenting; while words are being changed it only leaves them");
  assert.match(BRIDGE, /addEventListener\("contextmenu",function\(e\)\{if\(mine\(e\)\)return;e\.preventDefault\(\);e\.stopPropagation\(\);at\(e,e\)\}/);
  assert.match(BRIDGE, /servant==="app-preview-mode"/);
  assert.match(BRIDGE, /\["pushState","replaceState"\]/, "it follows the app's own navigation");
});
