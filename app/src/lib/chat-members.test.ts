import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { agentAnswers, audienceOf, mayWrite, mentionedPeople, openToOthers, peopleHere, whyReadOnly } from "./chat-members.ts";

const jo = { id: "usr_jo", name: "Jo Park" }, ana = { id: "usr_ana", name: "Ana Ruiz" }, pat = { id: "usr_pat", name: "Pat Tester" };
const member = (who: typeof jo, since = 0) => ({ ...who, since, invitedAt: 1000 });
const theirs = { readOnly: true, author: pat };

test("who can open a chat is one of three", () => {
  assert.equal(audienceOf({}), "people");
  assert.equal(audienceOf({ projectShared: true }), "project");
  assert.equal(audienceOf({ projectShared: true, shared: true }), "team");
  assert.equal(openToOthers({ members: [] }), false, "a chat of your own");
  assert.equal(openToOthers({ members: [member(jo)] }), true);
});

test("writing follows the server's answer; one that gives none keeps the old rule", () => {
  assert.equal(mayWrite({}, { role: "member" }), true, "your own");
  assert.equal(mayWrite({ ...theirs, canWrite: true }, { role: "member" }), true);
  assert.equal(mayWrite({ ...theirs, canWrite: false, shared: true }, { role: "owner" }), false);
  assert.equal(mayWrite({ ...theirs, shared: true }, { role: "member" }), false);
  assert.equal(mayWrite({ ...theirs, shared: true }, { role: "owner" }), true);
});

test("someone who can't write is told why", () => {
  assert.match(whyReadOnly({ ...theirs, members: [member(jo, 500)] }, jo), /from when you were added\. Pat Tester can let you see all of it/);
  assert.match(whyReadOnly({ ...theirs, shared: true, together: false }, jo), /Pat Tester can let people write from Share/);
  assert.match(whyReadOnly(theirs, jo), /hasn't shared this chat.*you own the server/);
});

test("the people to @ are the ones who can open it", () => {
  const everyone = [pat, jo, ana], ids = (chat: Parameters<typeof peopleHere>[0], people: { id: string; name: string }[] = []) => peopleHere(chat, everyone, { people } as never, pat.id).map(p => p.id);
  assert.deepEqual(ids({ members: [member(jo)] }), ["usr_jo"]);
  assert.deepEqual(ids({ shared: true }), ["usr_jo", "usr_ana"]);
  assert.deepEqual(ids({ projectShared: true }, [ana]), ["usr_ana"]);
  assert.deepEqual(peopleHere({ ...theirs, members: [member(jo)] }, everyone, undefined, jo.id).map(p => p.id), ["usr_pat"], "its starter counts");
});

test("the agent answers unless only people are named or it is switched off; the chip has the last word", () => {
  const ask = (text: string, off = false, chosen: boolean | null = null) => agentAnswers({ text, people: [jo, ana], off, chosen });
  assert.equal(ask("What does the page say?"), true);
  assert.equal(ask("@Jo-Park is it $55?"), false);
  assert.equal(ask("@Jo-Park look. @agent fix the page"), true);
  assert.equal(ask("Hello", true), false);
  assert.equal(ask("@agent hello", true), true);
  assert.equal(ask("@Jo-Park is it $55?", false, true), true);
  assert.equal(ask("Hello", false, false), false);
  assert.deepEqual(mentionedPeople("@jo-park and @Ana-Ruiz, see jo@example.gov", [jo, ana]), ["usr_jo", "usr_ana"]);
});

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
test("there is one chat screen: someone else's chat is not a second, read-only one", () => {
  const screen = read("app/chat/[id].tsx");
  assert.doesNotMatch(screen, /SharedChatView|sharedBanner/);
  assert.match(screen, /\{canWrite \? <Composer /);
  assert.match(screen, /whyReadOnly\(/);
  assert.match(screen, /You're no longer in this chat/);
});

test("the Share panel says what sharing does, and removing someone names them", () => {
  const panel = read("components/SharePanel.tsx");
  assert.match(panel, /Everyone who can open it can write in it, and see what the agent finds or makes here\. "\}Server owners can open every chat\./);
  assert.match(panel, /label=\{`Remove \$\{m\.name\} from this chat`\}/);
  assert.match(panel, /<Radio /);
  // A removed person can't decide any more: a server owner does, and is not called the one who started it.
  assert.match(panel, /mine = own \|\| chat\.manages === true/);
  assert.match(panel, /\{own \? "You, started this chat" : "Started this chat"\}/);
});
