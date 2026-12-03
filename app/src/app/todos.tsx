import { useCallback, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BallRefreshControl } from "../components/BallRefreshControl";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { LogTimeline } from "../components/LogTimeline";
import { Composer } from "../components/Messaging";
import { openNewChat } from "../lib/new-chat";
import { mergeDays, type TimelineDay } from "../lib/log-timeline";
import { logDraft, todoFilterSummary } from "../lib/todo-list";
import { useFeatures } from "../lib/features";
import { useProjects } from "../lib/projects-store";
import { accountId, api, ServerError, type Account, type TodoItem } from "../lib/server";
import { useSession } from "../lib/session";
import { radius, space, typography, createThemedStyles } from "../lib/theme";
import { ServeLoader } from "../components/ServeLoader";

// The Log: a timeline of what happened, newest day first, for every entry you can see. Yours, the ones for you, and
// your projects'. It is read here and changed by telling Agent in the message box at the bottom, which starts a
// chat with Agent like any other; nothing on this screen adds, edits, moves or deletes an entry. Filter it by person, project or release, and copy an update to paste elsewhere.
// ?project= and ?release= open a filtered log (a project page links here) and ?id= opens one entry's details. The
// route is still /todos, so links and notifications from before the rename keep working.
type Scope = "mine" | "all";
const EMPTY = "Nothing logged yet. Tell Agent what you are working on or what you finished, or take notes in Notetaker and the follow-ups are proposed here.";
// How close to the end of the page the older days are asked for.
const NEAR_END = 600;

export default function Todos() {
  const { account } = useSession();
  const params = useLocalSearchParams<{ id?: string; project?: string; release?: string }>();
  return account ? <LogScreen key={`${accountId(account)}:${account.token}:${params.id ?? ""}:${params.project ?? ""}:${params.release ?? ""}`} account={account} params={params} /> : null;
}

function LogScreen({ account, params }: { account: Account; params: { id?: string; project?: string; release?: string } }) {
  const styles = useStyles();
  const projects = useProjects();
  const features = useFeatures();
  const [scope, setScope] = useState<Scope>("all");
  const [project, setProject] = useState<string | undefined>(params.project);
  const [release, setRelease] = useState<string | undefined>(params.release);
  // The days shown, the moment before which older days are still to load (null: none), and the entries the updates
  // are written from. All three belong to one set of filters.
  const [shown, setShown] = useState<{ filter: string; days: TimelineDay[]; next: number | null; todos: TodoItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const version = useRef(0);
  const loading = useRef(false);
  const moreInFlight = useRef(false);
  const filter = `${scope}:${project ?? ""}:${release ?? ""}`;
  const current = shown?.filter === filter ? shown : null;

  // Read the newest days again. Older days already loaded by scrolling back stay as they are.
  const load = useCallback(async () => {
    const request = ++version.current;
    loading.current = true;
    try {
      const query = { project, release, mine: scope === "mine" };
      const [page, entries] = await Promise.all([api.logTimeline(account, query), api.todos(account, { ...query, status: "all" })]);
      if (request !== version.current) return;
      setShown(had => had?.filter === filter
        ? { filter, days: mergeDays(had.days, page.days), next: had.days.length > page.days.length ? had.next : page.next, todos: entries.todos }
        : { filter, days: page.days, next: page.next, todos: entries.todos });
      setError(null);
    } catch (e) {
      if (request === version.current) {
        setError(e instanceof ServerError ? e.message : "Couldn't load the log. Check your connection and pull down to try again.");
        setShown(had => had?.filter === filter ? had : { filter, days: [], next: null, todos: [] });
      }
    } finally { if (request === version.current) loading.current = false; }
  }, [account, project, release, scope, filter]);
  // The agent changes entries while this is open.
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => { if (AppState.currentState === "active" && !loading.current) void load(); }, 5000);
    return () => { version.current++; loading.current = false; clearInterval(timer); };
  }, [load]));

  // Scrolling back: the days before the oldest one shown.
  const next = current?.next ?? null;
  const more = async () => {
    if (!next || moreInFlight.current) return;
    moreInFlight.current = true; setLoadingMore(true);
    try {
      const page = await api.logTimeline(account, { project, release, mine: scope === "mine", before: next });
      setShown(had => had?.filter === filter ? { ...had, days: mergeDays(had.days, page.days), next: page.next } : had);
    } catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't load earlier days. Check your connection and try again."); }
    finally { moreInFlight.current = false; setLoadingMore(false); }
  };

  const list = projects?.list ?? [];
  const chosen = list.find(p => p.id === project);
  const chip = (label: string, on: boolean, press: () => void) => (
    <Pressable key={label} accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={label} onPress={press} style={[styles.chip, on && styles.chipOn]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
  // The filters are out of the way until asked for: the options hold them, and a line above the timeline says which are on.
  const filters = <View testID="log-filters">
    <Text style={styles.label}>Show</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel="Whose work" style={styles.group}>
      {chip("Everyone's", scope === "all", () => setScope("all"))}
      {chip("Mine", scope === "mine", () => setScope("mine"))}
    </View>
    {list.length ? <>
      <Text style={styles.label}>Project</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Project" style={styles.group}>
        {chip("All projects", !project, () => { setProject(undefined); setRelease(undefined); })}
        {list.map(p => chip(p.name, project === p.id, () => { setProject(p.id); setRelease(undefined); }))}
      </View>
    </> : null}
    {chosen?.releases.length ? <>
      <Text style={styles.label}>Release</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Release" style={styles.group}>
        {chip("Any release", !release, () => setRelease(undefined))}
        {chosen.releases.map(r => chip(r.name, release === r.id, () => setRelease(r.id)))}
      </View>
    </> : null}
  </View>;
  const summary = todoFilterSummary({ mine: scope === "mine", project: chosen?.name, release: chosen?.releases.find(r => r.id === release)?.name, done: false });
  // The message box sends its words to a new chat with Agent (in the chosen project), the chat opens, and the reply is
  // written there.
  const ask = async (text: string) => {
    if (!text.trim()) return false;
    openNewChat(account, project ? { projectId: project } : {}, { ask: `${logDraft()}${text.trim()}` });
    return true;
  };
  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}>
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" scrollEventThrottle={200}
      onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => { if (contentSize.height - contentOffset.y - layoutMeasurement.height < NEAR_END) void more(); }}
      refreshControl={<BallRefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Stack.Screen options={{ title: chosen ? `${chosen.name} log` : "Log" }} />
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {/* While other filters load, what was shown stays, so the options (which hold the filters) stay open. */}
      {shown === null ? <ServeLoader style={{ marginTop: space.xl }} />
        : <LogTimeline account={account} days={shown.days} todos={shown.todos} more={next !== null} loadingMore={loadingMore} onMore={() => void more()} filters={filters} filterSummary={summary} showProject={!project} canPlan={features.channels} openEntry={params.id} onReload={() => void load()} empty={current ? EMPTY : ""} />}
    </ScrollView>
    <Composer draftKey="log-ask" projectId={project} placeholder="Tell Agent what to change in the log" allowAttachments={false} clearOnSend onSend={ask} />
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  // A column of sentences: no wider than reads well.
  content: { padding: space.side, paddingBottom: space.xxl, maxWidth: 760, width: "100%", alignSelf: "center" },
  label: { ...typography.label, color: colors.muted, marginTop: space.sm, marginBottom: space.xs },
  group: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.background, maxWidth: 220 },
  chipOn: { backgroundColor: colors.blueSoft, borderColor: colors.blue },
  chipText: { ...typography.label, color: colors.ink },
  chipTextOn: { color: colors.blueDark },
  error: { ...typography.caption, color: colors.red, backgroundColor: colors.redSoft, padding: space.sm, borderRadius: radius.sm, marginVertical: space.xs },
}));
