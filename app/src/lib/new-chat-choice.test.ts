import test from "node:test";
import assert from "node:assert/strict";
import { choiceName, defaultChoice, resolveChoice, liveChoice, liveProject, liveProjects, needsNewChat, newChatOptions, offered, remembered } from "./new-chat-choice.ts";
import type { Projects } from "./projects-store.ts";

const projects = { list: [{ id: "expo", name: "Expo app" }] } as unknown as Projects;

test("choices the server offers", () => {
  assert.equal(offered(projects, "expo"), true);
  assert.equal(offered(projects, "vibe"), false, "a choice remembered from before prototypes were removed");
  assert.equal(offered(projects, "gone"), false);
  assert.equal(offered(null, "expo"), false);
  assert.equal(offered(projects, null), false);
});

test("a chat with no project (older chats) is named that", () => {
  assert.equal(choiceName(projects, "expo"), "Expo app");
  assert.equal(choiceName(projects, "gone"), "No project");
  assert.equal(choiceName(null, "expo"), "No project");
});

test("there is no 'just the agent' choice: with nothing usable remembered, a new chat is about the first project", () => {
  const p = (id: string, name: string) => ({ id, name }) as unknown as Projects["list"][number];
  const list: Projects = { list: [p("servant", "Servant"), p("expo", "Expo app")] };
  assert.equal(defaultChoice(list), "servant");
  assert.equal(resolveChoice(list, null), "servant");
  assert.equal(resolveChoice(list, "gone"), "servant");
  assert.equal(resolveChoice(list, "expo"), "expo");
  assert.equal(resolveChoice(list, "vibe"), "servant", "remembered from before prototypes were removed");
  assert.equal(defaultChoice({ list: [] }), null, "in no project: the agent alone");
  assert.equal(defaultChoice(null), null);
});

test("request body per choice", () => {
  assert.deepEqual(newChatOptions("expo"), { projectId: "expo" });
  assert.deepEqual(newChatOptions(null), {});
});

test("moving between projects keeps the chat", () => {
  assert.equal(needsNewChat(null, "expo"), false);
  assert.equal(needsNewChat("expo", null), false);
  assert.equal(needsNewChat("expo", "expo"), false);
});

test("prototyping an app is offered only where it is set up and the person can write", () => {
  const p = (id: string, name: string, live: boolean, canWrite: boolean) => ({ id, name, live, canWrite }) as unknown as Projects["list"][number];
  const projects: Projects = { list: [p("example-app", "Example app", true, true), p("servant", "Servant", true, false), p("docs", "Docs", false, true)] };
  assert.deepEqual(liveProjects(projects).map(x => x.id), ["example-app"]);
  assert.deepEqual(liveProjects(null), []);
  assert.equal(liveChoice("example-app"), "live:example-app");
  assert.equal(liveProject("live:example-app"), "example-app");
  assert.equal(liveProject("example-app"), null);
  assert.equal(liveProject(null), null);
  assert.equal(offered(projects, liveChoice("example-app")), true);
  assert.equal(offered(projects, liveChoice("servant")), false, "read access only");
  assert.equal(offered(projects, liveChoice("docs")), false, "the project does not say how to run its app");
  assert.equal(choiceName(projects, liveChoice("example-app")), "Prototype Example app");
  assert.equal(choiceName(projects, liveChoice("docs")), "No project");
  assert.deepEqual(newChatOptions(liveChoice("example-app")), { projectId: "example-app", mode: "live" });
});

test("a live prototype is fixed when its chat is made, and is never the remembered choice", () => {
  const live = liveChoice("example-app");
  assert.equal(needsNewChat(null, live), true);
  assert.equal(needsNewChat("example-app", live), true, "the same project, as a plain chat");
  assert.equal(needsNewChat(live, "example-app"), true);
  assert.equal(needsNewChat(live, liveChoice("servant")), true);
  assert.equal(needsNewChat(live, live), false);
  assert.equal(remembered(live), "", "each one starts a development server: asked for every time");
  assert.equal(remembered("example-app"), "example-app");
  assert.equal(remembered(null), "");
});
