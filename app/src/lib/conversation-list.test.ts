import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a browser gets the recycling list and a phone keeps the list it had", () => {
  const source = read("./conversation-list.ts"), screen = read("../app/chat/[id].tsx");
  assert.match(source, /export const RECYCLING_CONVERSATION_LIST = Platform\.OS === "web";/);
  assert.match(source, /recycling \? \[\.\.\.newestFirst\]\.reverse\(\) : newestFirst/, "the order given is not changed in place");
  assert.match(screen, /RECYCLING_CONVERSATION_LIST \? [^]*?<FlashList[^]*?<FlatList[^]*?inverted/, "the phone's list is upside down, newest first");
});

test("the compiler that saves re-renders is on, and the gesture and animation libraries are the app's own dependencies", () => {
  const config = JSON.parse(read("../../app.json"));
  assert.equal(config.expo.experiments.reactCompiler, true);
  const packages = JSON.parse(read("../../package.json")).dependencies;
  for (const name of ["@shopify/flash-list", "react-native-gesture-handler", "react-native-reanimated", "react-native-worklets"]) assert.ok(packages[name], name);
});
