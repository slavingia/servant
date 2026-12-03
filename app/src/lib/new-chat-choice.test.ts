import test from "node:test";
import assert from "node:assert/strict";
import { VIBE_CHOICE, canonical, choiceName, defaultChoice, resolveChoice, liveChoice, liveProject, liveProjects, needsNewChat, newChatOptions, offered, pickable, remembered } from "./new-chat-choice.ts";
import type { Projects } from "./projects-store.ts";

const projects = { list: [{ id: "expo", name: "Expo app" }], vibeCoder: false, vibe: true } as unknown as Projects;

test("choices the server offers", () => {
  assert.equal(offered(projects, "expo"), true);
  assert.equal(offered(projects, VIBE_CHOICE), true);
  assert.equal(offered(projects, "gone"), false);
  assert.equal(offered({ ...projects, vibe: false }, VIBE_CHOICE), false);
  assert.equal(offered(null, "expo"), false);
  assert.equal(offered(projects, null), false);
});

test("a chat with no project (older chats) is named that", () => {
  assert.equal(choiceName(projects, "expo"), "Expo app");
  assert.equal(choiceName(projects, VIBE_CHOICE), "Prototyping");
  assert.equal(choiceName(projects, "gone"), "No project");
  assert.equal(choiceName(null, "expo"), "No project");
});

test("there is no 'just the agent' choice: with nothing usable remembered, a new chat is about the first project", () => {
  const p = (id: string, name: string) => ({ id, name }) as unknown as Projects["list"][number];
  const list: Projects = { list: [p("prototypes", "Prototypes"), p("servant", "Servant"), p("expo", "Expo app")], vibeCoder: false, vibe: true, vibeProject: "prototypes" };
  assert.equal(defaultChoice(list), "servant", "the prototypes project is Prototyping, not a project row");
  assert.equal(resolveChoice(list, null), "servant");
  assert.equal(resolveChoice(list, "gone"), "servant");
  assert.equal(resolveChoice(list, "expo"), "expo");
  assert.equal(resolveChoice(list, "prototypes"), VIBE_CHOICE);
  assert.equal(defaultChoice({ ...list, list: [p("prototypes", "Prototypes")] }), VIBE_CHOICE, "no project but prototyping");
  assert.equal(defaultChoice({ list: [], vibeCoder: false, vibe: false } as unknown as Projects), null, "in no project: the agent alone");
  assert.equal(defaultChoice(null), null);
});

test("request body per choice", () => {
  assert.deepEqual(newChatOptions(VIBE_CHOICE), { mode: "vibe" });
  assert.deepEqual(newChatOptions("expo"), { projectId: "expo" });
  assert.deepEqual(newChatOptions(null), {});
});

test("only vibe mode needs a fresh chat", () => {
  assert.equal(needsNewChat(null, "expo"), false);
  assert.equal(needsNewChat("expo", null), false);
  assert.equal(needsNewChat(null, VIBE_CHOICE), true);
  assert.equal(needsNewChat(VIBE_CHOICE, "expo"), true);
  assert.equal(needsNewChat(VIBE_CHOICE, VIBE_CHOICE), false);
});

test("prototyping and its project are one choice: listed once, old picks of the project mean Prototyping", () => {
  const p = (id: string, name: string) => ({ id, name }) as unknown as Projects["list"][number];
  const projects: Projects = { list: [p("servant", "Servant"), p("prototypes", "Prototypes")], vibeCoder: false, vibe: true, vibeProject: "prototypes" };
  assert.deepEqual(pickable(projects).map(x => x.id), ["servant"]);
  assert.equal(canonical(projects, "prototypes"), VIBE_CHOICE);
  assert.equal(choiceName(projects, "prototypes"), "Prototyping");
  assert.equal(offered(projects, "prototypes"), true);
  const off: Projects = { ...projects, vibe: false };
  assert.deepEqual(pickable(off).map(x => x.id), ["servant", "prototypes"]);
  assert.equal(canonical(off, "prototypes"), "prototypes");
});

test("prototyping an app is offered only where it is set up and the person can write", () => {
  const p = (id: string, name: string, live: boolean, canWrite: boolean) => ({ id, name, live, canWrite }) as unknown as Projects["list"][number];
  const projects: Projects = { list: [p("example-app", "Example app", true, true), p("servant", "Servant", true, false), p("docs", "Docs", false, true)], vibeCoder: false, vibe: true };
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
  assert.equal(needsNewChat(live, VIBE_CHOICE), true);
  assert.equal(needsNewChat(live, live), false);
  assert.equal(remembered(live), "", "each one starts a development server: asked for every time");
  assert.equal(remembered("example-app"), "example-app");
  assert.equal(remembered(VIBE_CHOICE), VIBE_CHOICE);
  assert.equal(remembered(null), "");
});
