import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Button } from "./Button";
import { changeWithAgent } from "../lib/log-chat";
import { api, ServerError, type Account, type LogEvent, type TodoComment, type TodoItem } from "../lib/server";
import { releaseDate } from "../lib/releases";
import { dueLine, historyLine, logDraft, loggedBy, pointsText, PRIORITY_LABEL, sortTodos, STAGE_LABEL, todoCountLine, todoMeta, todoStage, TYPE_LABEL } from "../lib/todo-list";
import { savedWorkLabel } from "../lib/saved-report";
import { radius, space, typography, createThemedStyles, pressedDim } from "../lib/theme";

// A recording's follow-ups in the log, to read: a plain list, open entries first. Nothing here adds, edits, moves,
// ticks off or deletes an entry: the log is changed by telling Agent, and "Change with Agent" opens that chat with the
// first words written. A row opens the entry's details (LogEntry, which the Log's timeline opens too): its fields,
// description, comments and history, with who gets the credit.
type Props = {
  account: Account;
  todos: TodoItem[];
  empty?: string;
  /** What the chat with Agent opens about: a recording's follow-ups. */
  about?: { recording: string };
};

export function LogList({ account, todos, empty = "Nothing logged yet", about }: Props) {
  const styles = useStyles();
  // The entry whose details are open.
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ordered = useMemo(() => sortTodos(todos), [todos]);
  const open = ordered.filter(t => t.status === "open");
  const done = ordered.filter(t => t.status === "done");
  const opened = todos.find(t => t.id === openId) ?? null;

  // Start a chat with Agent about the follow-ups or one entry. The words are written; nothing is sent.
  const change = async (entry?: TodoItem) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { setOpenId(null); await changeWithAgent(account, logDraft(entry ?? about), entry?.projectId); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't start a chat with Agent. Check your connection and try again."); }
    finally { setBusy(false); }
  };

  const row = (t: TodoItem) => {
    const finished = t.status === "done";
    const meta = todoMeta(t);
    const due = dueLine(t);
    const stuck = !finished && t.blocked ? `Blocked: ${t.blocked.reason}` : "";
    const from = t.proposed && t.source?.title ? `From ${t.source.title}` : "";
    const rest = [from, meta].filter(Boolean).join(" · ");
    return (
      <Pressable key={t.id} testID={`log-entry-${t.id}`} accessibilityRole="button" accessibilityLabel={`${t.text}. ${STAGE_LABEL[todoStage(t)]}${stuck ? `, ${stuck}` : ""}. Details`} onPress={() => setOpenId(t.id)} style={({ pressed }) => [styles.row, finished && styles.rowDone, pressed && pressedDim]}>
        <Text style={[styles.text, finished && styles.textDone]}>{t.text}</Text>
        {/* One quiet line: what stands out (blocked, when it is due), then who it is for and where it belongs. */}
        {stuck || due || rest ? <Text style={styles.meta}>
          {stuck ? <Text testID="log-blocked" style={styles.alarm}>{stuck}</Text> : null}{stuck && (due || rest) ? " · " : ""}
          {due ? <Text testID="log-due" style={due.overdue ? styles.alarm : undefined}>{due.text}</Text> : null}{due && rest ? " · " : ""}
          {rest}
        </Text> : null}
      </Pressable>
    );
  };

  const count = todoCountLine(open.length, done.length);
  return (
    <View>
      {/* The one way to change anything. */}
      <View testID="log-actions" style={styles.actions}>
        <Button testID="log-change" label="Change with Agent" compact busy={busy} onPress={() => void change()} />
      </View>
      {count ? <Text testID="log-count" style={styles.count}>{count}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {open.length ? open.map(row) : !done.length ? <Text style={styles.empty}>{empty}</Text> : null}
      {done.length ? <View>{open.length ? <Text style={styles.divider}>Done</Text> : null}{done.map(row)}</View> : null}
      {opened ? <LogEntry key={opened.id} account={account} entry={opened} busy={busy} onClose={() => setOpenId(null)} onChange={() => void change(opened)} /> : null}
    </View>
  );
}

// One entry, to read: where it stands, what it is, who it is for, its description, what was said on it and what
// happened to it. The only thing to do here is tell Agent what should change.
export function LogEntry({ account, entry, busy, onClose, onChange }: { account: Account; entry: TodoItem; busy: boolean; onClose: () => void; onChange: () => void }) {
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
    <Modal transparent animationType="fade" onRequestClose={onClose}>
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
                  {/* What happened first, then when: a time never stands alone. */}
                  <Text selectable style={styles.commentText}>{historyLine(event)}</Text>
                  <Text style={styles.commentBy}>{savedWorkLabel(event.at)}</Text>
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

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  // Controls are at least 44 points by their own size: hit slop does nothing in a browser or the Mac app.
  actions: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.xs },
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
  comments: { gap: space.sm, marginBottom: space.sm },
  commentBy: { ...typography.caption, color: colors.muted },
  commentText: { ...typography.body, color: colors.ink },
  sheetButtons: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.md },
}));
