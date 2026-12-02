import { useCallback, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BallRefreshControl } from "../components/BallRefreshControl";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { LogList } from "../components/LogList";
import { todoFilterSummary } from "../lib/todo-list";
import { Button } from "../components/Button";
import { useFeatures } from "../lib/features";
import { useProjects } from "../lib/projects-store";
import { accountId, api, ServerError, type Account, type TodoItem } from "../lib/server";
import { useSession } from "../lib/session";
import { radius, space, typography, createThemedStyles } from "../lib/theme";
import { ServeLoader } from "../components/ServeLoader";

// The log: every entry you can see, as a board of Proposed, To do, In progress and Done. Yours, the ones for you, and
// your projects'. It is read here and changed by telling Agent ("Change with Agent"); nothing on this screen adds,
// edits, moves or deletes an entry. Filter it by person, project, release or epic, and copy an update to paste
// elsewhere. ?project= and ?release= open a filtered board (a project page links here). The route is still /todos,
// so links and notifications from before the rename keep working.
type Scope = "mine" | "all";
const EMPTY = "Nothing logged yet. Tell Agent what you are working on or what you finished, or take notes in Notetaker and the follow-ups are proposed here.";

export default function Todos() {
  const { account } = useSession();
  const params = useLocalSearchParams<{ id?: string; project?: string; release?: string }>();
  return account ? <TodoScreen key={`${accountId(account)}:${account.token}:${params.id ?? ""}:${params.project ?? ""}:${params.release ?? ""}`} account={account} params={params} /> : null;
}

function TodoScreen({ account, params }: { account: Account; params: { id?: string; project?: string; release?: string } }) {
  const styles = useStyles();
  const projects = useProjects();
  const features = useFeatures();
  const [scope, setScope] = useState<Scope>("all");
  const [project, setProject] = useState<string | undefined>(params.project);
  const [release, setRelease] = useState<string | undefined>(params.release);
  // Show one epic and the to-dos under it.
  const [epic, setEpic] = useState<{ id: string; text: string } | undefined>();
  const [selectedId, setSelectedId] = useState(params.id);
  const [todos, setTodos] = useState<TodoItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const version = useRef(0);
  const loading = useRef(false);

  const load = useCallback(async () => {
    const request = ++version.current;
    loading.current = true;
    try {
      const rows = selectedId ? [(await api.todo(account, selectedId)).todo]
        : (await api.todos(account, { project, release, status: "all", mine: scope === "mine", epic: epic?.id })).todos;
      if (request === version.current) { setTodos(rows); setError(null); }
    } catch (e) {
      if (request === version.current) {
        setError(e instanceof ServerError ? e.message : "Couldn't load the log. Check your connection and pull down to try again.");
        setTodos([]);
      }
    } finally { if (request === version.current) loading.current = false; }
  }, [account, project, release, scope, epic, selectedId]);
  // The agent changes entries while this is open.
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => { if (AppState.currentState === "active" && !loading.current) void load(); }, 5000);
    return () => { version.current++; loading.current = false; clearInterval(timer); };
  }, [load]));

  const list = projects?.list ?? [];
  const epics = (todos ?? []).filter(t => t.type === "epic");
  const current = list.find(p => p.id === project);
  const chip = (label: string, on: boolean, press: () => void) => (
    <Pressable key={label} accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={label} onPress={press} style={[styles.chip, on && styles.chipOn]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
  // The filters are out of the way until asked for: the list's options hold them, and the line above the list
  // says which are on.
  const filters = selectedId ? undefined : <View testID="log-filters">
    <Text style={styles.label}>Show</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel="Whose entries" style={styles.group}>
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
    {current?.releases.length ? <>
      <Text style={styles.label}>Release</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Release" style={styles.group}>
        {chip("Any release", !release, () => setRelease(undefined))}
        {current.releases.map(r => chip(r.name, release === r.id, () => setRelease(r.id)))}
      </View>
    </> : null}
    {epics.length || epic ? <>
      <Text style={styles.label}>Epic</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Epic" style={styles.group}>
        {chip("All epics", !epic, () => setEpic(undefined))}
        {epics.map(e => chip(e.text, epic?.id === e.id, () => setEpic({ id: e.id, text: e.text })))}
      </View>
    </> : null}
  </View>;
  const summary = [todoFilterSummary({ mine: scope === "mine", project: current?.name, release: current?.releases.find(r => r.id === release)?.name, done: false }),
    epic?.text].filter(Boolean).join(" · ");
  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={<BallRefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Stack.Screen options={{ title: current ? `${current.name} log` : "Log" }} />
      {selectedId ? <Button label="The whole log" kind="link" onPress={() => setSelectedId(undefined)} /> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {todos === null ? <ServeLoader style={{ marginTop: space.xl }} />
        : <LogList account={account} todos={todos} board={!selectedId} filters={filters} filterSummary={summary} canPlan={features.channels} onReload={() => void load()} empty={selectedId ? "This entry is no longer in the log." : EMPTY} />}
    </ScrollView>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  // Wide enough for three columns side by side.
  content: { padding: space.side, paddingBottom: space.xxl, maxWidth: 1120, width: "100%", alignSelf: "center" },
  label: { ...typography.label, color: colors.muted, marginTop: space.sm, marginBottom: space.xs },
  group: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.background, maxWidth: 220 },
  chipOn: { backgroundColor: colors.blueSoft, borderColor: colors.blue },
  chipText: { ...typography.label, color: colors.ink },
  chipTextOn: { color: colors.blueDark },
  error: { ...typography.caption, color: colors.red, backgroundColor: colors.redSoft, padding: space.sm, borderRadius: radius.sm, marginVertical: space.xs },
}));
