import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { router, Stack } from "expo-router";
import { Button, ButtonGroup, IconButton } from "./Button";
import { changeWithAgent } from "../lib/log-chat";
import { LOG_REPORTS, logReport, type LogReportKind } from "../lib/log-reports";
import { api, ServerError, type Account, type Conversation, type LogEvent, type TodoComment, type TodoItem, type TodoStage } from "../lib/server";
import { releaseDate } from "../lib/releases";
import { boardColumns, columnPoints, dueLine, historyLine, logDraft, loggedBy, pointsText, PRIORITY_LABEL, shownStages, SORT_LABEL, sortColumn, sortTodos, STAGE_LABEL, todoCountLine, todoMeta, todoStage, trackerMeta, TYPE_LABEL, type BoardSort } from "../lib/todo-list";
import { savedWorkLabel } from "../lib/saved-report";
import { radius, space, typography, useTheme, createThemedStyles } from "../lib/theme";

// The log, to read. Nothing here adds, edits, moves, ticks off or deletes an entry: the log is changed by telling
// Agent, and "Change with Agent" opens that chat with the first words written. A row opens the entry's details: its
// fields, description, comments and history, with who gets the credit. "Copy update" writes a check-in, a weekly
// update, blockers, a release plan or a Teams update from the entries shown and copies it.
//
// On its own screen it is a board: Proposed (while something is proposed), To do, In progress and Done. In a wide
// window the columns sit side by side; on a phone one shows at a time. Under a recording's notes it is a plain list.
type Props = {
  account: Account;
  todos: TodoItem[];
  /** Re-read from the server (the agent may have changed something). */
  onReload?: () => void;
  empty?: string;
  /** The screen's filters, shown at the top of the list's options. */
  filters?: ReactNode;
  /** Which filters are on, in a few words ("Mine · Example app"). */
  filterSummary?: string;
  /** Lay the entries out as a board. */
  board?: boolean;
  /** What the chat with Agent opens about when it is not the whole log: a recording's follow-ups. */
  about?: { recording: string };
  /** Offer to plan from a channel's messages (the server has channels on). */
  canPlan?: boolean;
};
// The columns need this much room side by side; below it the board shows one at a time.
const BOARD_MIN_WIDTH = 720;
// The Done column grows for ever; it starts with the latest few.
const DONE_SHOWN = 10;
const EMPTY_COLUMN: Record<TodoStage, string> = { proposed: "Nothing proposed", todo: "Nothing to do", doing: "Nothing in progress", done: "Nothing done yet" };

export function LogList({ account, todos, onReload, empty = "Nothing logged yet", filters, filterSummary = "", board = false, about, canPlan = false }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  // The entry whose details are open.
  const [openId, setOpenId] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [reports, setReports] = useState(false);
  const [copied, setCopied] = useState<LogReportKind | null>(null);
  const [planning, setPlanning] = useState<Conversation[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<TodoStage>("todo");
  const [boardWidth, setBoardWidth] = useState(useWindowDimensions().width);
  const [allDone, setAllDone] = useState(false);
  const [sort, setSort] = useState<BoardSort>("manual");
  const sideBySide = board && boardWidth >= BOARD_MIN_WIDTH;

  const ordered = useMemo(() => sortTodos(todos), [todos]);
  const open = ordered.filter(t => t.status === "open");
  const done = ordered.filter(t => t.status === "done");
  const columns = useMemo(() => boardColumns(todos), [todos]);
  const stages = shownStages(columns);
  const column = stages.includes(shown) ? shown : "todo";
  const opened = todos.find(t => t.id === openId) ?? null;

  // Start a chat with Agent about the whole log, one entry, or a recording's follow-ups. The words are written; nothing is sent.
  const change = async (entry?: TodoItem) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { setOpenId(null); setMenu(false); await changeWithAgent(account, logDraft(entry ?? about), entry?.projectId); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't start a chat with Agent. Check your connection and try again."); }
    finally { setBusy(false); }
  };
  const copy = async (kind: LogReportKind) => {
    try { await Clipboard.setStringAsync(logReport(kind, todos, account.user)); setCopied(kind); setTimeout(() => setCopied(current => current === kind ? null : current), 2000); }
    catch { setError("Couldn't copy that. Try again."); }
  };
  const choosePlan = async () => {
    setError(null);
    try { setPlanning((await api.conversations(account)).filter(c => c.kind === "channel" && !c.archived)); }
    catch (e) { setMenu(false); setError(e instanceof ServerError ? e.message : "Couldn't load your channels. Try again."); }
  };
  const plan = async (channel: Conversation) => {
    if (busy) return;
    setBusy(true); setError(null); setMenu(false); setPlanning(null);
    try { const started = await api.planLog(account, channel.id); router.push({ pathname: "/chat/[id]", params: { id: started.chatId, title: `Plan from #${channel.title}` } }); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't start planning with Agent. Try again."); }
    finally { setBusy(false); }
  };

  const row = (t: TodoItem) => {
    const finished = t.status === "done";
    const meta = todoMeta(t);
    const due = dueLine(t);
    const tracker = board ? trackerMeta(t) : { lead: "", tail: "" };
    const stuck = !finished && t.blocked ? `Blocked: ${t.blocked.reason}` : "";
    const from = t.proposed && t.source?.title ? `From ${t.source.title}` : "";
    const parts = [stuck, due?.text, from, meta, tracker.tail].filter(Boolean);
    return (
      <Pressable key={t.id} testID={`log-entry-${t.id}`} accessibilityRole="button" accessibilityLabel={`${t.text}. ${STAGE_LABEL[todoStage(t)]}${stuck ? `, ${stuck}` : ""}. Details`} onPress={() => setOpenId(t.id)} style={[styles.row, finished && styles.rowDone]}>
        <Text style={[styles.text, finished && styles.textDone]}>{t.text}</Text>
        {/* One quiet line: its key and kind, then what stands out (blocked, when it is due), who it is for and where it belongs. */}
        {tracker.lead || parts.length ? <Text style={styles.meta}>
          {tracker.lead ? <Text testID="log-key">{tracker.lead}</Text> : null}{tracker.lead && parts.length ? " · " : ""}
          {stuck ? <Text testID="log-blocked" style={styles.alarm}>{stuck}</Text> : null}{stuck && parts.length > 1 ? " · " : ""}
          {due ? <Text testID="log-due" style={due.overdue ? styles.alarm : undefined}>{due.text}</Text> : null}{due && [from, meta, tracker.tail].some(Boolean) ? " · " : ""}
          {[from, meta, tracker.tail].filter(Boolean).join(" · ")}
        </Text> : null}
      </Pressable>
    );
  };

  const hasMenu = !!filters || board || !!onReload;
  const menuLabel = filters ? "Filter and options" : "Options";
  const openMenu = () => { setPlanning(null); setMenu(true); };
  const menuButton = hasMenu ? <IconButton testID="log-menu" icon="sort" label={menuLabel} edge={board ? undefined : "end"} onPress={openMenu} /> : null;
  const count = board ? filterSummary : todoCountLine(open.length, done.length, filterSummary);
  return (
    <View>
      {/* On the board the options button is in the screen's header: the system's own button on iOS, ours elsewhere. */}
      {board ? <Stack.Screen options={Platform.OS === "ios"
        ? { unstable_headerRightItems: () => [{ type: "button" as const, label: menuLabel, accessibilityLabel: menuLabel, icon: { type: "sfSymbol" as const, name: "line.3.horizontal.decrease" }, tintColor: colors.blue, hidesSharedBackground: true, onPress: openMenu }] }
        : { headerRight: () => <View style={styles.headerMenu}>{menuButton}</View> }} /> : null}
      {/* The one way to change anything, and the updates to paste elsewhere. */}
      <View testID="log-actions" style={styles.actions}>
        <ButtonGroup>
          <Button testID="log-change" label="Change with Agent" compact busy={busy} onPress={() => void change()} />
          {board ? <Button testID="log-copy" label="Copy update" kind="secondary" compact onPress={() => { setCopied(null); setReports(true); }} /> : null}
        </ButtonGroup>
        {!board ? menuButton : null}
      </View>
      {count ? <Text testID="log-count" style={styles.count}>{count}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {board ? (
        <View testID="log-board" onLayout={event => setBoardWidth(event.nativeEvent.layout.width)}>
          {sideBySide ? null : <View style={styles.boardBar}>
            {/* One column at a time where they do not fit: their names, each with how many it holds. */}
            <View accessibilityRole="radiogroup" accessibilityLabel="Column" style={styles.segments}>
              {stages.map(stage => {
                const on = column === stage;
                return (
                  <Pressable key={stage} testID={`log-segment-${stage}`} accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={`${STAGE_LABEL[stage]}, ${columns[stage].length}`}
                    onPress={() => setShown(stage)} style={[styles.segment, on && styles.segmentOn]}>
                    <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{STAGE_LABEL[stage]}</Text>
                    <Text style={[styles.segmentCount, on && styles.segmentTextOn]}>{columns[stage].length}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>}
          <View style={sideBySide ? styles.board : undefined}>{(sideBySide ? stages : [column]).map(stage => {
            const items = stage === "done" ? columns[stage] : sortColumn(columns[stage], sort);
            const points = columnPoints(items);
            const listed = stage === "done" && !allDone ? items.slice(0, DONE_SHOWN) : items;
            return (
              <View key={stage} testID={`log-column-${stage}`} style={sideBySide ? styles.column : undefined}>
                {sideBySide ? <View style={styles.columnHead}><Text accessibilityRole="header" style={styles.columnTitle}>{STAGE_LABEL[stage]}</Text><Text style={styles.columnCount}>{items.length}{points ? ` · ${points}` : ""}</Text></View> : null}
                {stage === "proposed" && items.length ? <Text style={styles.hint}>Planned by Agent from a meeting or a channel. Tell Agent which to accept or dismiss.</Text> : null}
                {listed.map(row)}
                {!todos.length && stage === "todo" ? <Text style={styles.empty}>{empty}</Text> : !items.length ? <Text style={styles.empty}>{EMPTY_COLUMN[stage]}</Text> : null}
                {items.length > listed.length ? <Button label={`Show all ${items.length}`} kind="link" compact onPress={() => setAllDone(true)} /> : null}
              </View>
            );
          })}</View>
        </View>
      ) : <>
        {open.length ? open.map(row) : !done.length ? <Text style={styles.empty}>{empty}</Text> : null}
        {done.length ? <View>{open.length ? <Text style={styles.divider}>Done</Text> : null}{done.map(row)}</View> : null}
      </>}
      {menu ? (
        <Modal transparent animationType="slide" onRequestClose={() => setMenu(false)}>
          <View style={styles.sheetWrap}>
            <Pressable accessibilityLabel="Close" accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={() => setMenu(false)} />
            <View testID="log-menu-sheet" accessibilityViewIsModal style={styles.sheet}>
              <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
                {planning ? <>
                  <Text accessibilityRole="header" style={styles.sheetTitle}>Plan from a channel</Text>
                  <Text style={styles.hint}>Agent reads the channel's latest messages in a private chat with you and proposes entries. Nothing is added as work until you accept it.</Text>
                  {planning.length ? planning.map(channel => <Button key={channel.id} label={`#${channel.title}`} kind="link" compact disabled={busy} onPress={() => void plan(channel)} />)
                    : <Text style={styles.empty}>You are not in any channels yet.</Text>}
                </> : <>
                  {filters}
                  {board ? <>
                    <Text style={styles.label}>Sort To do and In progress by</Text>
                    <View accessibilityRole="radiogroup" accessibilityLabel="Sort by" style={styles.choices}>
                      {(Object.keys(SORT_LABEL) as BoardSort[]).map(by => <Option key={by} label={SORT_LABEL[by]} on={sort === by} onPress={() => setSort(by)} />)}
                    </View>
                  </> : null}
                  {canPlan ? <View style={styles.menuActions}><Button testID="log-plan" label="Plan from a channel" kind="secondary" onPress={() => void choosePlan()} /></View> : null}
                </>}
              </ScrollView>
              <View style={styles.sheetButtons}>
                {planning ? <Button label="Back" kind="link" compact onPress={() => setPlanning(null)} /> : <>
                  {onReload ? <Button label="Refresh" kind="link" compact onPress={() => { setMenu(false); onReload(); }} /> : null}
                  {/* What was finished, by whom and when, is kept in the work log. */}
                  {board ? <Button label="Work log" kind="link" compact onPress={() => { setMenu(false); router.push({ pathname: "/saved", params: { view: "history" } }); }} /> : null}
                </>}
                <View style={{ flex: 1 }} />
                <Button label="Done" compact onPress={() => setMenu(false)} />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
      {reports ? (
        <Modal transparent animationType="slide" onRequestClose={() => setReports(false)}>
          <View style={styles.sheetWrap}>
            <Pressable accessibilityLabel="Close" accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={() => setReports(false)} />
            <View testID="log-copy-sheet" accessibilityViewIsModal style={styles.sheet}>
              <Text accessibilityRole="header" style={styles.sheetTitle}>Copy update</Text>
              <Text style={styles.hint}>Written from the {filterSummary ? `entries shown (${filterSummary})` : "entries shown"}, as plain text to paste into Teams, an email or a ticket.</Text>
              <ScrollView style={{ flexGrow: 0 }}>
                <View style={styles.reportList}>
                  {LOG_REPORTS.map(report => <Button key={report.kind} testID={`log-copy-${report.kind}`} label={copied === report.kind ? `${report.label} copied` : report.label} accessibilityLabel={copied === report.kind ? `${report.label} copied` : `Copy ${report.label}. ${report.detail}`} kind="secondary" icon="copy" onPress={() => void copy(report.kind)} />)}
                </View>
              </ScrollView>
              <View style={styles.sheetButtons}><View style={{ flex: 1 }} /><Button label="Done" compact onPress={() => setReports(false)} /></View>
            </View>
          </View>
        </Modal>
      ) : null}
      {opened ? <LogEntry key={opened.id} account={account} entry={opened} busy={busy} onClose={() => setOpenId(null)} onChange={() => void change(opened)} /> : null}
    </View>
  );
}

// One entry, to read: where it stands, what it is, who it is for, its description, what was said on it and what
// happened to it. The only thing to do here is tell Agent what should change.
function LogEntry({ account, entry, busy, onClose, onChange }: { account: Account; entry: TodoItem; busy: boolean; onClose: () => void; onChange: () => void }) {
  const styles = useStyles();
  const [comments, setComments] = useState<TodoComment[] | null>(null);
  const [history, setHistory] = useState<LogEvent[] | null>(null);
  useEffect(() => {
    let live = true;
    api.todoComments(account, entry.id).then(result => { if (live) setComments(result.comments); }).catch(() => { if (live) setComments([]); });
    // A server from before the log has no history to give.
    api.todoHistory(account, entry.id).then(result => { if (live) setHistory(result.history); }).catch(() => { if (live) setHistory([]); });
    return () => { live = false; };
  }, [account, entry.id, entry.updatedAt]);
  const stage = todoStage(entry);
  const due = entry.due ? `${releaseDate(entry.due)}${entry.dueFrom === "release" ? ", with its release" : ""}` : "";
  const facts: [string, string][] = ([
    ["Status", `${STAGE_LABEL[stage]}${entry.status !== "done" && entry.blocked ? `, blocked: ${entry.blocked.reason}` : ""}`],
    ["Type", TYPE_LABEL[entry.type ?? "task"]],
    ["Priority", entry.priority ? PRIORITY_LABEL[entry.priority] : ""],
    ["Estimate", pointsText(entry.estimate)],
    ["For", entry.assignee?.name ?? ""],
    ["Due", due],
    ["Project", entry.projectName ?? ""],
    ["Release", entry.releaseName ?? ""],
    ["Epic", entry.parentText ?? ""],
    ["Updates go to", entry.channelName ? `#${entry.channelName}` : ""],
    ["From", entry.source?.title ?? ""],
    ["Logged by", loggedBy(entry)],
    ["Done by", entry.status === "done" && entry.doneBy ? (entry.doneBy === "agent" ? "Agent" : entry.doneBy) : ""],
    ["Jira issue", entry.jiraKey ?? ""],
  ] as [string, string][]).filter(([, value]) => value);
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheetWrap}>
        <Pressable accessibilityLabel="Close" accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={onClose} />
        <View testID="log-details" accessibilityViewIsModal style={styles.sheet}>
          <ScrollView style={{ flexGrow: 0 }}>
            {entry.key ? <Text style={styles.detailKey}>{entry.key}</Text> : null}
            <Text accessibilityRole="header" selectable style={styles.sheetTitle}>{entry.text}</Text>
            {facts.map(([label, value]) => <View key={label} style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text selectable style={styles.factValue}>{value}</Text></View>)}
            {entry.description ? <><Text style={styles.label}>Description</Text><Text selectable style={styles.commentText}>{entry.description}</Text></> : null}
            <Text style={styles.label}>Comments</Text>
            {comments === null ? <Text style={styles.hint}>Loading comments</Text> : !comments.length ? <Text style={styles.hint}>No comments yet.</Text> : (
              <View testID="log-comments" style={styles.comments}>
                {comments.map(comment => <View key={comment.id}>
                  <Text style={styles.commentBy}>{comment.author.name} · {savedWorkLabel(comment.createdAt)}</Text>
                  <Text selectable style={styles.commentText}>{comment.text}</Text>
                </View>)}
              </View>
            )}
            {history?.length ? <>
              <Text style={styles.label}>History</Text>
              <View testID="log-history" style={styles.comments}>
                {history.map(event => <View key={event.id}>
                  <Text style={styles.commentBy}>{savedWorkLabel(event.at)}</Text>
                  <Text selectable style={styles.commentText}>{historyLine(event)}</Text>
                </View>)}
              </View>
            </> : null}
          </ScrollView>
          <Text style={styles.hint}>To change, comment on or finish this entry, tell Agent.</Text>
          <View style={styles.sheetButtons}>
            {entry.chatId ? <Button label="Open chat" kind="link" compact onPress={() => { onClose(); router.push({ pathname: "/chat/[id]", params: { id: entry.chatId!, title: entry.text } }); }} /> : null}
            <View style={{ flex: 1 }} />
            <Button label="Close" kind="secondary" compact onPress={onClose} />
            <Button testID="log-entry-change" label="Change with Agent" compact busy={busy} onPress={onChange} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Option({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const styles = useStyles();
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={label} onPress={onPress} style={[styles.option, on && styles.optionOn]}><Text style={[styles.optionText, on && styles.optionTextOn]}>{label}</Text></Pressable>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  // Controls are at least 44 points by their own size: hit slop does nothing in a browser or the Mac app.
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginBottom: space.xs },
  count: { ...typography.caption, color: colors.muted, marginBottom: space.xs },
  error: { ...typography.caption, color: colors.red, backgroundColor: colors.redSoft, padding: space.sm, borderRadius: radius.sm, marginVertical: space.xs },
  empty: { ...typography.body, color: colors.muted, paddingVertical: space.sm },
  divider: { ...typography.label, color: colors.muted, marginTop: space.lg, marginBottom: space.xxs },
  // A line of the log: the words, then one quiet line. Nothing is drawn between one entry and the next.
  row: { minHeight: 44, justifyContent: "center", paddingVertical: space.xs, backgroundColor: colors.background },
  rowDone: { opacity: 0.7 },
  text: { ...typography.body, color: colors.ink },
  textDone: { color: colors.muted },
  meta: { ...typography.caption, color: colors.muted, marginTop: space.xxs / 2 },
  // Blocked, and a day that has passed, are the things on the line that are not quiet.
  alarm: { color: colors.red },
  // The board. Side by side, each column is headed by its name and how many it holds, over a hairline.
  board: { flexDirection: "row", alignItems: "stretch", gap: space.xl },
  column: { flex: 1, minWidth: 0 },
  columnHead: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, marginBottom: space.xxs },
  headerMenu: { paddingRight: Platform.OS === "web" ? space.xs : 0 },
  boardBar: { flexDirection: "row", alignItems: "center", gap: space.xs, marginBottom: space.xs },
  columnTitle: { ...typography.label, color: colors.ink },
  columnCount: { ...typography.label, color: colors.muted },
  // One column at a time: the names in one control, the chosen one filled.
  segments: { flexDirection: "row", gap: space.xxs, padding: space.xxs, borderRadius: radius.md, backgroundColor: colors.surface, flex: 1, minWidth: 0 },
  segment: { flex: 1, minWidth: 0, minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: space.xs, borderRadius: radius.sm },
  segmentOn: { backgroundColor: colors.background },
  segmentText: { ...typography.label, color: colors.muted, textAlign: "center" },
  // Four columns side by side on a phone: the count sits under its name, so "In progress" keeps one line.
  segmentCount: { ...typography.caption, color: colors.muted, textAlign: "center" },
  segmentTextOn: { color: colors.ink },
  menuActions: { gap: space.xs, marginTop: space.md },
  reportList: { gap: space.xs, marginTop: space.md },
  sheetWrap: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.scrim },
  sheet: { backgroundColor: colors.background, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.side, maxHeight: "88%" },
  sheetTitle: { ...typography.heading, color: colors.ink, marginBottom: space.sm },
  detailKey: { ...typography.caption, color: colors.muted },
  // A fact of the entry: its name, then its value, which wraps.
  fact: { flexDirection: "row", gap: space.sm, paddingVertical: space.xxs },
  factLabel: { ...typography.label, color: colors.muted, width: 104 },
  factValue: { ...typography.body, color: colors.ink, flex: 1, minWidth: 0 },
  label: { ...typography.label, color: colors.muted, marginTop: space.md, marginBottom: space.xs },
  hint: { ...typography.caption, color: colors.muted, marginTop: space.xs },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  option: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.background, maxWidth: 220 },
  optionOn: { backgroundColor: colors.blueSoft, borderColor: colors.blue },
  optionText: { ...typography.label, color: colors.ink },
  optionTextOn: { color: colors.blueDark },
  comments: { gap: space.sm, marginBottom: space.sm },
  commentBy: { ...typography.caption, color: colors.muted },
  commentText: { ...typography.body, color: colors.ink },
  sheetButtons: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.md },
}));
