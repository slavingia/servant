import { useEffect, useState, type ReactNode } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { router, Stack } from "expo-router";
import { AppIcon } from "./AppIcon";
import { Button, IconButton } from "./Button";
import { LogEntry } from "./LogList";
import { changeWithAgent } from "../lib/log-chat";
import { LOG_REPORTS, logReport, type LogReportKind } from "../lib/log-reports";
import { dayHeading, foldDay, withoutOpenProposals, timelineLine, timelineMeta, type TimelineDay, type TimelineEvent } from "../lib/log-timeline";
import { api, ServerError, type Account, type Conversation, type TodoItem } from "../lib/server";
import { logDraft } from "../lib/todo-list";
import { radius, space, typography, useTheme, createThemedStyles, pressedDim } from "../lib/theme";

// The Log, to read: a timeline of what happened, newest day first. Under each day, one row for each thing: finished,
// started, blocked, time spent, logged, proposed, accepted, commented, reopened. The row says it as a sentence, with
// the time, who gets the credit and the project under it. Finished work reads as the main thing.
//
// Nothing here adds, edits, moves, ticks off or deletes an entry: the log is changed by telling Agent: the message box at the
// bottom of the screen starts that chat, and an entry's "Change with Agent" opens one with the first words written. A row opens its entry's details. The copy icon in the header ("Copy update") writes a
// check-in, a weekly update, blockers, a release plan or a Teams update from the log's entries and copies it.
type Props = {
  account: Account;
  /** The days loaded so far, newest first. */
  days: TimelineDay[];
  /** The log's entries under the same filters: what the updates are written from, and what is proposed. */
  todos: TodoItem[];
  /** There are older days to load, and how to ask for them. */
  more?: boolean;
  loadingMore?: boolean;
  onMore?: () => void;
  /** Re-read from the server (the agent may have changed something). */
  onReload?: () => void;
  /** The screen's filters, shown in the options. */
  filters?: ReactNode;
  /** Which filters are on, in a few words ("Mine · Example app"). */
  filterSummary?: string;
  /** Name each row's project (not when the timeline is one project's). */
  showProject?: boolean;
  /** Offer to plan from a channel's messages (the server has channels on). */
  canPlan?: boolean;
  /** An entry to open at once (a link or a notification named it). */
  openEntry?: string;
  empty?: string;
};
// What Agent proposed and nobody has accepted yet sits above the timeline, a few at a time.
const PROPOSED_SHOWN = 3;

export function LogTimeline({ account, days, todos, more = false, loadingMore = false, onMore, onReload, filters, filterSummary = "", showProject = true, canPlan = false, openEntry, empty = "Nothing logged yet" }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  // The entry whose details are open.
  const [openId, setOpenId] = useState<string | null>(openEntry ?? null);
  // An entry the list of entries does not hold (it is long, or filtered) is read on its own.
  const [fetched, setFetched] = useState<TodoItem | null>(null);
  const [menu, setMenu] = useState(false);
  const [reports, setReports] = useState(false);
  const [copied, setCopied] = useState<LogReportKind | null>(null);
  const [planning, setPlanning] = useState<Conversation[] | null>(null);
  const [allProposed, setAllProposed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listed = todos.find(t => t.id === openId) ?? null;
  const opened = listed ?? (fetched?.id === openId ? fetched : null);
  useEffect(() => {
    if (!openId || listed) return;
    let live = true;
    api.todo(account, openId).then(result => { if (live) setFetched(result.todo); })
      .catch(e => { if (live) { setOpenId(null); setError(e instanceof ServerError ? e.message : "Couldn't open that entry. Check your connection and try again."); } });
    return () => { live = false; };
  }, [account, openId, listed]);

  // Start a chat with Agent about the whole log or one entry. The words are written; nothing is sent.
  const change = async (entry?: TodoItem) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { setOpenId(null); setMenu(false); await changeWithAgent(account, logDraft(entry), entry?.projectId); }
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

  // One thing that happened. Finished work is the main thing: a tick and stronger words. Blocked is the loud one.
  const row = (event: TimelineEvent) => {
    const line = timelineLine(event);
    const meta = timelineMeta(event, { project: showProject });
    const finished = event.kind === "done", stuck = event.kind === "blocked";
    return (
      <Pressable key={event.id} testID={`log-event-${event.kind}`} accessibilityRole="button" accessibilityLabel={`${line}. ${meta}. Details`} onPress={() => setOpenId(event.todo.id)} style={({ pressed }) => [styles.row, pressed && pressedDim]}>
        <View style={styles.mark}>{finished ? <AppIcon name="check" size={18} color={colors.greenDark} strokeWidth={2.4} /> : stuck ? <AppIcon name="warning" size={18} color={colors.red} /> : <View style={styles.dot} />}</View>
        <View style={styles.words}>
          <Text style={finished ? styles.lineDone : styles.line}>{line}</Text>
          <Text style={styles.meta}>{meta}</Text>
        </View>
      </Pressable>
    );
  };
  const proposed = todos.filter(t => t.proposed && t.status !== "done");
  const openProposals = new Set(proposed.map(t => t.id));
  const proposal = (t: TodoItem) => {
    const meta = [t.source?.title ? `From ${t.source.title}` : "", t.assignee?.name ? `For ${t.assignee.name}` : "", t.projectName ?? ""].filter(Boolean).join(" · ");
    return (
      <Pressable key={t.id} testID={`log-proposed-${t.id}`} accessibilityRole="button" accessibilityLabel={`Proposed: ${t.text}. Details`} onPress={() => setOpenId(t.id)} style={({ pressed }) => [styles.proposal, pressed && pressedDim]}>
        <View style={styles.mark}><View style={styles.dot} /></View>
        <View style={styles.words}>
          <Text style={styles.line}>{t.text}</Text>
          {meta ? <Text style={styles.meta}>{meta}</Text> : null}
        </View>
      </Pressable>
    );
  };

  const menuLabel = "Filter and options";
  const openMenu = () => { setPlanning(null); setMenu(true); };
  const copyLabel = "Copy update";
  const openCopy = () => { setCopied(null); setReports(true); };
  return (
    <View>
      {/* Copy update and the options are icons in the screen's header: the system's own buttons on iOS, ours elsewhere.
          Changing the log is the message box at the bottom of the screen (app/todos.tsx). */}
      <Stack.Screen options={Platform.OS === "ios"
        ? { unstable_headerRightItems: () => [
          { type: "button" as const, label: copyLabel, accessibilityLabel: copyLabel, icon: { type: "sfSymbol" as const, name: "doc.on.doc" }, tintColor: colors.blue, hidesSharedBackground: true, onPress: openCopy },
          { type: "button" as const, label: menuLabel, accessibilityLabel: menuLabel, icon: { type: "sfSymbol" as const, name: "line.3.horizontal.decrease" }, tintColor: colors.blue, hidesSharedBackground: true, onPress: openMenu }] }
        : { headerRight: () => <View style={styles.headerMenu}><IconButton testID="log-copy" icon="copy" label={copyLabel} onPress={openCopy} /><IconButton testID="log-menu" icon="sort" label={menuLabel} onPress={openMenu} /></View> }} />
      {filterSummary ? <Text testID="log-count" style={styles.count}>{filterSummary}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {proposed.length ? (
        <View testID="log-proposed" style={styles.proposed}>
          <Text accessibilityRole="header" style={styles.proposedTitle}>Proposed by Agent</Text>
          <Text style={styles.proposedHint}>Planned from a meeting or a channel, not started yet. Tell Agent which to accept or dismiss.</Text>
          {(allProposed ? proposed : proposed.slice(0, PROPOSED_SHOWN)).map(proposal)}
          {proposed.length > PROPOSED_SHOWN && !allProposed ? <Button label={`Show all ${proposed.length} proposed`} kind="link" compact onPress={() => setAllProposed(true)} /> : null}
        </View>
      ) : null}
      <View testID="log-timeline">
        {days.map(day => (
          <View key={day.day} testID={`log-day-${day.day}`}>
            <Text accessibilityRole="header" style={styles.day}>{dayHeading(day.day)}</Text>
            {foldDay(withoutOpenProposals(day.events, openProposals)).map(row)}
          </View>
        ))}
        {!days.length ? <Text style={styles.empty}>{empty}</Text> : null}
        {more ? <View style={styles.more}><Button testID="log-more" label="Show earlier days" kind="link" compact busy={loadingMore} onPress={() => onMore?.()} /></View> : null}
      </View>
      {menu ? (
        <Modal transparent animationType="fade" onRequestClose={() => setMenu(false)}>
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
                  {canPlan ? <View style={styles.menuActions}><Button testID="log-plan" label="Plan from a channel" kind="secondary" onPress={() => void choosePlan()} /></View> : null}
                </>}
              </ScrollView>
              <View style={styles.sheetButtons}>
                {planning ? <Button label="Back" kind="link" compact onPress={() => setPlanning(null)} />
                  : onReload ? <Button label="Refresh" kind="link" compact onPress={() => { setMenu(false); onReload(); }} /> : null}
                <View style={{ flex: 1 }} />
                <Button label="Done" compact onPress={() => setMenu(false)} />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
      {reports ? (
        <Modal transparent animationType="fade" onRequestClose={() => setReports(false)}>
          <View style={styles.sheetWrap}>
            <Pressable accessibilityLabel="Close" accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={() => setReports(false)} />
            <View testID="log-copy-sheet" accessibilityViewIsModal style={styles.sheet}>
              <Text accessibilityRole="header" style={styles.sheetTitle}>Copy update</Text>
              <Text style={styles.hint}>Written from the log's entries{filterSummary ? ` (${filterSummary})` : ""}, as plain text to paste into Teams, an email or a ticket.</Text>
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

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  headerMenu: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingRight: Platform.OS === "web" ? space.xs : 0 },
  count: { ...typography.caption, color: colors.muted, marginBottom: space.xs },
  error: { ...typography.caption, color: colors.red, backgroundColor: colors.redSoft, padding: space.sm, borderRadius: radius.sm, marginVertical: space.xs },
  empty: { ...typography.body, color: colors.muted, paddingVertical: space.sm },
  // A day: its name over a hairline, then what happened in it.
  day: { ...typography.label, color: colors.muted, marginTop: space.lg, paddingBottom: space.xs, marginBottom: space.xxs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  // One thing that happened: a mark, the sentence, then one quiet line. Controls are at least 44 points by their own size.
  row: { minHeight: 44, flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: space.xs, backgroundColor: colors.background },
  proposal: { minHeight: 44, flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: space.xs },
  // The mark sits on the sentence's first line.
  mark: { width: 20, height: typography.body.lineHeight, alignItems: "center", justifyContent: "center" },
  dot: { width: 6, height: 6, borderRadius: radius.sm, backgroundColor: colors.muted },
  words: { flex: 1, minWidth: 0 },
  line: { ...typography.body, color: colors.ink },
  lineDone: { ...typography.bodyStrong, color: colors.ink },
  meta: { ...typography.caption, color: colors.muted, marginTop: space.xxs / 2 },
  // What is proposed: a quiet box above the timeline.
  proposed: { marginTop: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.surface },
  proposedTitle: { ...typography.label, color: colors.ink },
  proposedHint: { ...typography.caption, color: colors.muted, marginTop: space.xxs, marginBottom: space.xxs },
  more: { alignItems: "flex-start", marginTop: space.sm },
  menuActions: { gap: space.xs, marginTop: space.md },
  reportList: { gap: space.xs, marginTop: space.md },
  sheetWrap: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.scrim },
  sheet: { backgroundColor: colors.background, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.side, maxHeight: "88%" },
  sheetTitle: { ...typography.heading, color: colors.ink, marginBottom: space.sm },
  hint: { ...typography.caption, color: colors.muted, marginTop: space.xs },
  sheetButtons: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.md },
}));
