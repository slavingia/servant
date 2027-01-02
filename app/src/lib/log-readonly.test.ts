// The owner: "Turn todos into logs. This means it's not editable in the ui except by chatting with an agent."
// And: "Log isn't todos just shows log of stuff done by day like timeline more then anything."
// The Log screen is a timeline of what happened, by day; it and the follow-ups under a recording offer one thing to
// do about an entry: Change with Agent. These read the screens' source, so an editing control, or the board, cannot
// come back unnoticed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
const screen = read("components/LogView.tsx");
const list = read("components/LogList.tsx");
const timeline = read("components/LogTimeline.tsx");
const recording = read("app/recordings/[id].tsx");
const server = read("lib/server.ts");
const style = (source: string, name: string) => source.match(new RegExp(`\\n  ${name}: \\{([^\\n]*)\\},`))?.[1] ?? "";
const minHeight = (source: string, name: string) => Number(style(source, name).match(/minHeight: (\d+)/)?.[1] ?? 0);

test("nothing on the Log adds, edits, moves, ticks off or deletes an entry", () => {
  for (const [name, source] of [["the list", list], ["the timeline", timeline], ["the screen", screen]] as const) {
    assert.doesNotMatch(source, /<TextInput|TextInput\b/, `${name} has no field to type in`);
    assert.doesNotMatch(source, /CheckBox|accessibilityRole="checkbox"/, `${name} has no box to tick`);
    assert.doesNotMatch(source, /ReorderableList|draggable|onDragStart|onDrop\b|onLongPress/, `${name} has nothing to drag`);
    assert.doesNotMatch(source, /kind="danger"|label="Delete"|label="Save"|label="Add comment"|Send to Agent|Tag several|Mark done|label="Start"/, `${name} has no button that changes an entry`);
    assert.doesNotMatch(source, /method: "(POST|PATCH|PUT|DELETE)"/, `${name} writes nothing itself`);
  }
  // The app's client has no call that creates, changes, reorders or deletes an entry any more.
  assert.doesNotMatch(server, /addTodo|updateTodo|deleteTodo|reorderTodos|bulkTodos|addTodoComment|sendTodoToAgent|TodoPatch/);
  const writes = [...server.matchAll(/request\(a, [`"]\/v1\/(?:todos|log)[^,]*, \{ method: "(\w+)"/g)].map(match => match[0]);
  assert.deepEqual(writes, ['request(a, "/v1/log/plan", { method: "POST"'], "the only write is asking Agent to plan from a channel");
  // What the timeline and the list are given: things to show and a way to re-read them. No way to change them is passed in.
  for (const source of [list, timeline]) assert.doesNotMatch(source.slice(source.indexOf("type Props = {"), source.indexOf("};", source.indexOf("type Props = {"))), /onChange|onBusyChange|allowAdd/);
  assert.match(screen, /<LogTimeline account=\{account\} days=\{shown\.days\} todos=\{shown\.todos\} more=\{next !== null\} loadingMore=\{loadingMore\} onMore=\{\(\) => void more\(\)\} filters=\{filters\} filterSummary=\{summary\} showProject=\{!project\} canPlan=\{features\.channels\} openEntry=\{params\.id\} onReload=/);
  assert.match(recording, /<LogList account=\{account\} todos=\{recording\.todos\} about=\{\{ recording: recording\.title \|\| "this voice memo" \}\} empty=/);
});

test("the Log is a timeline by day, not a board: no columns, no column picker, no Proposed tab, no sorting", () => {
  assert.match(timeline, /<Text accessibilityRole="header" style=\{styles\.day\}>\{dayHeading\(day\.day\)\}<\/Text>\n\s*\{foldDay\(withoutOpenProposals\(day\.events, openProposals\)\)\.map\(row\)\}/, "a heading for each day, then what happened in it");
  assert.match(timeline, /const line = timelineLine\(event\);\n\s*const meta = timelineMeta\(event, \{ project: showProject \}\);/, "a row is the sentence, then the time, the credit and the project");
  assert.match(timeline, /<Text style=\{finished \? styles\.lineDone : styles\.line\}>\{line\}<\/Text>/);
  assert.match(style(timeline, "lineDone"), /typography\.bodyStrong/, "finished work reads as the main thing");
  assert.match(timeline, /finished \? <AppIcon name="check"/);
  for (const source of [timeline, screen, list]) {
    assert.doesNotMatch(source, /log-board|log-column|log-segment|boardColumns|shownStages|sortColumn|columnPoints|SORT_LABEL|accessibilityLabel="Column"|sideBySide/);
    assert.doesNotMatch(source.replace(/\/\/[^\n]*/g, ""), /\bboard\b/i);
  }
  assert.doesNotMatch(read("lib/todo-list.ts"), /boardColumns|shownStages|sortColumn|columnPoints/);
  // It asks the server for the timeline in this device's days, and for older days by the moment the last page ended.
  assert.match(server, /logTimeline: \(a: Account, query: \{ before\?: number; days\?: number; project\?: string; release\?: string; mine\?: boolean \} = \{\}\) => \{/);
  assert.match(server, /const timeZone = Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone;\n\s*if \(timeZone\) q\.set\("tz", timeZone\);/);
  assert.match(screen, /const page = await api\.logTimeline\(account, \{ project, release, mine: scope === "mine", before: next \}\);/);
  assert.match(screen, /if \(contentSize\.height - contentOffset\.y - layoutMeasurement\.height < NEAR_END\) void more\(\);/, "scrolling back loads older days");
  assert.match(timeline, /\{more \? <View style=\{styles\.more\}><Button testID="log-more" label="Show earlier days" kind="link" compact busy=\{loadingMore\}/, "and so does a button, where scrolling does not");
});

test("the one thing to do is Change with Agent: a new chat with the first words written, and nothing sent", () => {
  assert.match(list, /<Button testID="log-change" label="Change with Agent" compact busy=\{busy\} onPress=\{\(\) => void change\(\)\} \/>/);
  // The owner: "Chat with an agent box à la normal agent chat at bottom of page and copy to clipboard icon. This will get
  // rid of those two buttons." The Log itself has a message box at the bottom instead of "Change with Agent" and
  // "Copy update" buttons: what is typed goes to a new chat with Agent, which opens and sends it.
  assert.doesNotMatch(timeline, /testID="log-change"|label="Copy update"/);
  assert.match(screen, /<Composer draftKey="log-ask" projectId=\{project\} placeholder="Tell Agent what to change in the log" allowAttachments=\{false\} clearOnSend onSend=\{ask\} \/>/);
  assert.match(screen, /openNewChat\(account, project \? \{ projectId: project \} : \{\}, \{ ask: `\$\{logDraft\(\)\}\$\{text\.trim\(\)\}` \}\);/);
  const chatScreen = read("app/chat/[id].tsx");
  assert.match(chatScreen, /asked\.current = true;\n    if \(ask\) router\.setParams\(\{ ask: undefined \}\);\n    void send\(message\.text, message\.files\)/, "sent once, and not again on coming back");
  assert.match(timeline, /await changeWithAgent\(account, logDraft\(entry\), entry\?\.projectId\);/);
  assert.match(timeline, /<LogEntry key=\{opened\.id\} account=\{account\} entry=\{opened\} busy=\{busy\} onClose=\{\(\) => setOpenId\(null\)\} onChange=\{\(\) => void change\(opened\)\} \/>/);
  assert.match(list, /<Button testID="log-entry-change" label="Change with Agent" compact busy=\{busy\} onPress=\{onChange\} \/>/, "and from an entry's details, about that entry");
  assert.match(list, /await changeWithAgent\(account, logDraft\(entry \?\? about\), entry\?\.projectId\);/);
  const chat = read("lib/log-chat.ts");
  assert.match(chat, /const chat = await api\.newChat\(account, projectId \? \{ projectId \} : \{\}\);/);
  assert.match(chat, /setDraft\(`account:\$\{accountId\(account\)\}:\$\{account\.user\.id\}:chat:\$\{chat\.id\}`, draft\);/);
  assert.doesNotMatch(chat, /sendMessage|\/messages/, "the person sends it, not the button");
  // The composer reads its unsent words from the same key.
  assert.match(read("components/Messaging.tsx"), /const draftKey = account && conversationDraftKey \? `account:\$\{accountId\(account\)\}:\$\{account\.user\.id\}:\$\{conversationDraftKey\}` : undefined;/);
  assert.match(read("app/chat/[id].tsx"), /draftKey=\{`chat:\$\{id\}`\} autoFocus=\{compose === "1"\}/);
  assert.match(list, /To change, comment on or finish this entry, tell Agent\./);
});

test("a row opens the entry to read: its facts, description, comments and history, with who gets the credit", () => {
  assert.match(timeline, /<Pressable key=\{event\.id\} testID=\{`log-event-\$\{event\.kind\}`\} accessibilityRole="button" accessibilityLabel=\{`\$\{line\}\. \$\{meta\}\. Details`\} onPress=\{\(\) => setOpenId\(event\.todo\.id\)\}/);
  assert.match(timeline, /api\.todo\(account, openId\)\.then\(result => \{ if \(live\) setFetched\(result\.todo\); \}\)/, "an entry the screen does not hold is read on its own");
  assert.match(list, /<Pressable key=\{t\.id\} testID=\{`log-entry-\$\{t\.id\}`\} accessibilityRole="button" accessibilityLabel=\{`\$\{t\.text\}\. \$\{STAGE_LABEL\[todoStage\(t\)\]\}\$\{stuck \? `, \$\{stuck\}` : ""\}\. Details`\} onPress=\{\(\) => setOpenId\(t\.id\)\}/);
  const details = list.slice(list.indexOf("export function LogEntry("), list.indexOf("const useStyles"));
  for (const label of ["Status", "Type", "Priority", "Estimate", "For", "Due", "Project", "Release", "Epic", "From", "Logged by", "Done by", "Jira issue"]) assert.match(details, new RegExp(`\\["${label}", `), label);
  assert.match(details, /api\.todoComments\(account, entry\.id\)/);
  assert.match(details, /api\.todoHistory\(account, entry\.id\)/);
  assert.match(details, /<Text selectable style=\{styles\.commentText\}>\{historyLine\(event\)\}<\/Text>/);
  assert.match(details, /\["Done by", entry\.status === "done" && entry\.doneBy \? \(entry\.doneBy === "agent" \? "Agent" : entry\.doneBy\) : ""\]/);
  assert.doesNotMatch(details, /numberOfLines/, "everything in it wraps");
  assert.doesNotMatch(timeline, /numberOfLines/, "and so does every row of the timeline");
  // Blocked is the loud thing on the timeline; in a list, blocked and a day that has passed.
  assert.match(timeline, /stuck \? <AppIcon name="warning" size=\{18\} color=\{colors\.red\} \/>/);
  assert.match(list, /const stuck = !finished && t\.blocked \? `Blocked: \$\{t\.blocked\.reason\}` : "";/);
  assert.match(list, /\{stuck \? <Text testID="log-blocked" style=\{styles\.alarm\}>\{stuck\}<\/Text> : null\}/);
  assert.match(style(list, "alarm"), /color: colors\.red/);
});

test("what Agent proposed sits above the timeline until it is accepted; planning from a channel is asked of Agent", () => {
  assert.match(timeline, /const proposed = todos\.filter\(t => t\.proposed && t\.status !== "done"\);/);
  assert.match(timeline, /<Text accessibilityRole="header" style=\{styles\.proposedTitle\}>Proposed by Agent<\/Text>/);
  assert.match(timeline, /Planned from a meeting or a channel, not started yet\. Tell Agent which to accept or dismiss\./);
  assert.match(timeline, /t\.source\?\.title \? `From \$\{t\.source\.title\}` : ""/);
  assert.match(timeline, /\{canPlan \? <View style=\{styles\.menuActions\}><Button testID="log-plan" label="Plan from a channel" kind="secondary"/);
  assert.match(timeline, /const started = await api\.planLog\(account, channel\.id\);/);
  assert.match(timeline, /Nothing is added as work until you accept it\./);
});

test("every control is at least 44 points by its own size, and the options are in the screen's header", () => {
  assert.ok(minHeight(screen, "chip") >= 44, "filter choices");
  assert.ok(minHeight(list, "row") >= 44, "an entry's row");
  assert.ok(minHeight(timeline, "row") >= 44, "a row of the timeline");
  assert.ok(minHeight(timeline, "proposal") >= 44, "a proposal");
  for (const source of [list, timeline]) {
    assert.doesNotMatch(source, /hitSlop/, "hit slop does nothing in a browser or the Mac app");
    const controls = source.split("<Pressable").slice(1).map(rest => rest.match(/style=\{(?:\(\{ pressed \}\) => )?\[?([\w.]+)/)?.[1] ?? "no style");
    assert.deepEqual(controls.filter(name => !["styles.row", "styles.proposal", "StyleSheet.absoluteFill"].includes(name)), []);
  }
  assert.match(timeline, /icon: \{ type: "sfSymbol" as const, name: "line\.3\.horizontal\.decrease" \}, tintColor: colors\.blue, hidesSharedBackground: true, onPress: openMenu/, "the system's own button on iOS");
  assert.match(timeline, /icon: \{ type: "sfSymbol" as const, name: "doc\.on\.doc" \}, tintColor: colors\.blue, hidesSharedBackground: true, onPress: openCopy/, "copy is an icon too");
  assert.match(timeline, /: \{ headerRight: \(\) => <View style=\{styles\.headerMenu\}><IconButton testID="log-copy" icon="copy" label=\{copyLabel\} onPress=\{openCopy\} \/><IconButton testID="log-menu" icon="sort" label=\{menuLabel\} onPress=\{openMenu\} \/><\/View> \}\}/);
});

test("the screen is called Log everywhere a person reads its name; the address stays /todos", () => {
  assert.match(read("app/_layout.tsx"), /<Stack\.Screen name="todos" options=\{\{ title: "Log", \.\.\.sidebarScreen \}\} \/>/);
  assert.match(read("lib/destinations.ts"), /\{ id: "todos", label: "Log", icon: "check", path: "\/todos"/);
  assert.match(screen, /<Stack\.Screen options=\{\{ title: chosen \? `\$\{chosen\.name\} log` : "Log" \}\} \/>/);
  assert.match(screen, /const EMPTY = "Nothing logged yet\. Tell Agent what you are working on or what you finished/);
  assert.match(recording, /<Text accessibilityRole="header" style=\{styles\.section\}>Follow-ups in the log<\/Text>/);
  for (const source of [screen, list, timeline]) assert.doesNotMatch(source.replace(/\/\/[^\n]*/g, ""), /To-dos?\b|to-dos?\b/, "no screen text still says to-do");
  assert.match(screen, /api\.todos\(account, \{ \.\.\.query, status: "all" \}\)/, "the updates are written from finished entries too");
});

// "These should basically feed into work log too": a finished entry's line says when it was started and whether it
// met its due date, on the screen and in the report.
test("the work log says when a finished entry was started and whether it was on time", async () => {
  const { workLogDue } = await import("./work-log.ts");
  const { buildWorkLogReport } = await import("./saved-report.ts");
  const entry = (due: string | null, at: number, startedAt: number | null = null) => ({
    kind: "todo" as const, id: "todo:done_1", at, todoId: "todo_1", createdAt: 1000, reopenedAt: null, originKind: null, startedAt, due,
    completedBy: { kind: "person" as const, id: "pat", name: "Pat Tester" },
    source: { text: "Confirm the vendor list", projectId: null, projectName: null, releaseId: null, releaseName: null, channelId: null, channelName: null },
  });
  const noon = (day: number) => Date.UTC(2026, 10, day, 17);
  assert.equal(workLogDue(entry("2026-11-20", noon(14)), "America/New_York"), "Due Nov 20, 2026. Done on time");
  assert.equal(workLogDue(entry("2026-11-13", noon(14)), "America/New_York"), "Due Nov 13, 2026. Done 1 day late");
  assert.equal(workLogDue(entry("2026-11-14", Date.UTC(2026, 10, 15, 3)), "America/New_York"), "Due Nov 14, 2026. Done on time", "the day is the reader's");
  assert.equal(workLogDue(entry(null, noon(14))), "");
  const report = buildWorkLogReport([entry("2026-11-10", noon(14), noon(12))], { period: "all", generatedAt: noon(15), serverName: "Example team", personName: "Pat Tester", timeZone: "America/New_York" }).markdown;
  assert.match(report, /\*\*Started\*\*\n\n> [^\n]*Nov 12, 2026/);
  assert.match(report, /\*\*Due\*\*\n\n> Due Nov 10, 2026\. Done 4 days late/);
  const saved = read("app/saved.tsx");
  assert.match(saved, /\{workLogDue\(item\) \? <Text testID=\{`work-log-due-\$\{item\.id\}`\} style=\{styles\.logMeta\}>\{workLogDue\(item\)\}<\/Text> : null\}/);
  assert.match(saved, /item\.kind === "todo" \? <View style=\{styles\.logDetails\}>/);
});
