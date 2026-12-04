import { useCallback, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { IssueBoard } from "../components/IssueBoard";
import { LivePreview } from "../components/LivePreview";
import { Documents } from "../components/Documents";
import { LogView } from "../components/LogView";
import { useWideLayout } from "../lib/layout";
import { rememberProject } from "../lib/projects-store";
import { api, ServerError, type Project } from "../lib/server";
import { useSession } from "../lib/session";
import { radius, space, typography, createThemedStyles, pressedDim } from "../lib/theme";
import { ServeLoader } from "../components/ServeLoader";
import { Button } from "../components/Button";
import { openNewChat } from "../lib/new-chat";

// Log first. ?tab= opens one directly; links from before (releases, chats, about) open the Log.
// Only tabs with something in them show: Issues when the repo has issue files, Log when it has a line, Preview
// when the project says how to run its app or has an exported app preview, Documents always (the project's
// architecture, security and other documents, docs/projects.md#documents). One tab alone shows no tab bar.
const TABS = ["log", "issues", "documents", "preview"] as const;
type Tab = typeof TABS[number];
const isTab = (v: unknown): v is Tab => TABS.includes(v as Tab);

// One project: its repo's GitHub issues as a board (filtered by release), its log, and its app running live from the
// server's own checkout of main (docs/live-prototyping.md#preview-of-local-main).
export default function ProjectScreen() {
  const styles = useStyles();
  const { account } = useSession();
  const wide = useWideLayout();
  const { id, tab: wanted, page: docPage } = useLocalSearchParams<{ id: string; tab?: string; page?: string }>();
  // What's loaded is tagged with its project id, so moving to another project (the sidebar) starts clean.
  const [page, setPage] = useState<{ id: string; project: Project; hasPreview: boolean } | null>(null);
  // Which tabs have something in them, so only those show: any issue files, any line of the log.
  const [content, setContent] = useState<{ id: string; issues: boolean; log: boolean } | null>(null);
  const [picked, setPicked] = useState<{ id: string; tab: Tab } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const project = page && page.id === id ? page.project : null;

  const load = useCallback(async () => {
    if (!account || !id) return;
    try {
      const detail = await api.project(account, String(id));
      const p = detail.project;
      setPage({ id: String(id), project: p, hasPreview: !!detail.appPreview });
      const [board, log] = await Promise.all([
        api.projectIssues(account, String(id)).catch(() => undefined),
        api.logTimeline(account, { project: String(id), days: 1 }).catch(() => undefined),
      ]);
      // A probe that failed keeps what was known (or shows the tab), so a bad moment doesn't hide one.
      setContent(prev => {
        const was = prev?.id === String(id) ? prev : null;
        return { id: String(id), issues: board === undefined ? was?.issues ?? true : !!board?.issues.length, log: log === undefined ? was?.log ?? true : log.days.length > 0 };
      });
      rememberProject(p, account);
      setError(null);
    } catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't load this project"); }
  }, [account, id]);
  // Teammates' changes show up while the page is open: re-read every few seconds.
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, 5000);
    return () => clearInterval(timer);
  }, [load]));
  if (!account) return null;

  const has = content && content.id === id ? content : null;
  if (!project || !has) return <View style={styles.root}><Stack.Screen options={{ title: "Project" }} />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : <ServeLoader style={{ marginTop: space.xxl }} />}
  </View>;

  const { hasPreview } = page!;
  const filled = TABS.filter(t => t === "preview" ? !!project.live || hasPreview : t === "documents" ? true : has[t]);
  // Nothing anywhere yet: the Log, with its empty state, and no tab bar.
  // Documents always shows, so a project with nothing else yet still has its Log beside it.
  const tabs: Tab[] = filled.some(t => t !== "documents") ? filled : ["log", "documents"];
  // A link to one of the project's documents (?page=) opens the Documents tab.
  const asked: Tab = picked?.id === id ? picked.tab : isTab(wanted) ? wanted : docPage ? "documents" : "log";
  const shown: Tab = tabs.includes(asked) ? asked : tabs[0]!;
  const labels: Record<Tab, string> = { issues: "Issues", log: "Log", documents: "Documents", preview: "Preview" };
  // Something said about the preview (a comment, edits) becomes a new agent chat in this project, written out and waiting to be sent.
  const ask = (text: string) => { openNewChat(account, { projectId: project.id }, {}, text); };
  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: project.name }} />
      {tabs.length < 2 && !error && !(shown === "preview" && (hasPreview || (project.live && project.canWrite))) ? null : <View style={styles.header}>
        {tabs.length < 2 ? null : <View accessibilityRole="tablist" style={styles.tabs}>
          {tabs.map(key => <Pressable key={key} testID={`project-tab-${key}`} accessibilityRole="tab" accessibilityState={{ selected: shown === key }} aria-selected={shown === key} onPress={() => setPicked({ id: String(id), tab: key })} style={({ pressed }) => [styles.tab, shown === key && styles.tabOn, pressed && pressedDim]}>
            <Text style={[styles.tabText, shown === key && styles.tabTextOn]}>{labels[key]}</Text>
          </Pressable>)}
        </View>}
        {error ? <Text accessibilityRole="alert" style={styles.inlineError}>{error}</Text> : null}
        {shown === "preview" && (hasPreview || (project.live && project.canWrite)) ? <View style={styles.previewActions}>
          {/* A chat with the app running beside it, from a checkout of its own (docs/live-prototyping.md). It starts a
              development server on the server's computer, so it is for people who can write in the project. */}
          {project.live && project.canWrite ? <Button testID="prototype-the-app" label="Prototype a change" kind="secondary" compact
            onPress={() => { setError(null); openNewChat(account, { projectId: project.id, mode: "live" }); }} /> : null}
          {hasPreview ? <Button testID="open-app-preview" label="Open app preview" kind="secondary" compact
            onPress={() => router.push({ pathname: "/app-preview", params: { id: project.id } })} /> : null}
        </View> : null}
      </View>}
      {shown === "documents" ? <Documents key={project.id} account={account} projectId={project.id} />
        : shown === "log" ? <LogView key={project.id} account={account} params={{ project: project.id }} fixed />
        : shown === "preview" ? (project.live
          ? <LivePreview key={project.id} account={account} projectId={project.id} stacked={!wide} readOnly={false} onAsk={ask} />
          : <Text style={styles.empty}>This project's app is exported, not run live. Open app preview shows what was on main when it was built.</Text>)
        : <IssueBoard key={project.id} account={account} project={project} />}
    </View>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  error: { ...typography.caption, color: colors.red, marginHorizontal: space.side, marginVertical: space.sm },
  inlineError: { ...typography.caption, color: colors.red, marginTop: space.xs },
  previewActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.xs, marginTop: space.sm },
  // The same segmented control as Files.
  header: { paddingHorizontal: space.side, paddingTop: space.sm, paddingBottom: space.xs },
  tabs: { flexDirection: "row", backgroundColor: colors.surface, borderRadius: radius.pill, padding: 3, width: "100%", maxWidth: 400, alignSelf: "center" },
  tab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, paddingHorizontal: space.xs },
  tabOn: { backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  tabText: { ...typography.captionStrong, color: colors.muted },
  tabTextOn: { color: colors.ink },
  empty: { ...typography.caption, color: colors.muted, marginHorizontal: space.side, marginVertical: space.sm },
}));
