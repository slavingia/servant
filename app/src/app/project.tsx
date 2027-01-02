import { useCallback, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { AppIcon } from "../components/AppIcon";
import { Button } from "../components/Button";
import { ChatRow } from "../components/ChatRow";
import { LivePreview } from "../components/LivePreview";
import { StartChat } from "../components/NewChat";
import { ProjectDetails, ProjectDetailsPanel } from "../components/ProjectDetails";
import { ServeLoader } from "../components/ServeLoader";
import { openingChat } from "../lib/chat-cache";
import { useChatLists } from "../lib/chats-store";
import { useWideLayout } from "../lib/layout";
import { openNewChat } from "../lib/new-chat";
import { detailsSummary } from "../lib/project-details";
import { rememberProject, useProjects } from "../lib/projects-store";
import { api, ServerError, type Chat, type Project } from "../lib/server";
import { useSession } from "../lib/session";
import { projectChats } from "../lib/sidebar-chats";
import { createThemedStyles, radius, space, typography, useTheme } from "../lib/theme";

// A window this wide has room for what the project shares beside its chats.
const BESIDE_MIN_WIDTH = 1240;

// One project: a box that starts a chat in it, its chats, and what those chats share: instructions, files and people. Its app, running from the server's own checkout of main
// (docs/live-prototyping.md#preview-of-local-main), is one press away (?tab=preview).

export default function ProjectScreen() {
  const styles = useStyles();
  const { account } = useSession();
  const { colors } = useTheme();
  const wide = useWideLayout(), beside = useWindowDimensions().width >= BESIDE_MIN_WIDTH && wide;
  const [details, setDetails] = useState(false);
  const { id, tab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const known = useProjects()?.list.find(p => p.id === id);
  // What's loaded is tagged with its project id, so moving to another project (the sidebar) starts clean.
  const [page, setPage] = useState<{ id: string; project: Project; hasPreview: boolean } | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const loaded = page?.id === id ? page : null, project = loaded?.project ?? known;
  const error = failed?.id === id ? failed.message : null;
  const lists = useChatLists();

  const load = useCallback(async () => {
    if (!account || !id) return;
    try {
      const detail = await api.project(account, id);
      setPage({ id, project: detail.project, hasPreview: !!detail.appPreview });
      rememberProject(detail.project, account);
      setFailed(null);
    } catch (e) { setFailed({ id, message: e instanceof ServerError ? e.message : "Couldn't load this project" }); }
  }, [account, id]);
  // Teammates' changes show up while the page is open.
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, 5000);
    return () => clearInterval(timer);
  }, [load]));
  const changed = (next: Project) => { setPage(p => p?.id === next.id ? { ...p, project: next } : p); if (account) rememberProject(next, account); };
  if (!account) return null;
  if (!project) return <View style={styles.root}><Stack.Screen options={{ title: "Project", headerRight: undefined }} />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : <ServeLoader style={{ marginTop: space.xxl }} />}
  </View>;

  const preview = tab === "preview";
  const hasApp = !!project.live || !!loaded?.hasPreview;
  const seeApp = () => project.live ? router.setParams({ tab: "preview" }) : router.push({ pathname: "/app-preview", params: { id: project.id } });
  const header = preview ? <Button testID="project-chats" label="Show chats" kind="secondary" compact onPress={() => router.setParams({ tab: undefined })} />
    : hasApp ? <Button testID="project-app" label="See the app" kind="secondary" compact onPress={seeApp} /> : null;
  const chats = lists && projectChats(lists.mine, lists.others, project.id);
  const open = (chat: Chat) => {
    openingChat(account, chat.id);
    router.push({ pathname: "/chat/[id]", params: { id: chat.id, title: chat.title, ...(chat.readOnly ? { readOnly: "1", author: chat.author?.name ?? "" } : { mine: "1" }) } });
  };
  return <View style={styles.root}>
    <Stack.Screen options={{ title: project.name, headerRight: header ? () => <View style={styles.headerRight}>{header}</View> : undefined }} />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {preview ? (project.live
        // Something said about the app becomes a new chat in this project, written out and waiting to be sent.
        ? <LivePreview key={project.id} account={account} projectId={project.id} stacked={!wide} readOnly={false} onAsk={text => openNewChat(account, { projectId: project.id }, {}, text)} />
        : <Text style={styles.nothing}>This project doesn't say how to run its app.</Text>)
      : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, wide && styles.pageWide, beside && styles.pageBeside]}>
        <View style={[styles.column, beside && styles.columnBeside]}>
          {project.description ? <Text style={styles.description}>{project.description}</Text> : null}
          <StartChat key={project.id} placeholder={`Start a chat in ${project.name}`} draftKey={`project:${project.id}`} choice={project.id} />
          {beside ? null : <Pressable testID="project-details" accessibilityRole="button" accessibilityLabel={`Instructions, files and people. ${detailsSummary(project, account.serverName)}`} onPress={() => setDetails(true)} style={({ pressed }) => [styles.details, pressed && styles.pressed]}>
            <View style={styles.detailsCopy}>
              <Text style={styles.detailsLabel}>Instructions, files and people</Text>
              <Text style={styles.detailsSummary}>{detailsSummary(project, account.serverName)}</Text>
            </View>
            <AppIcon name="chevronRight" size={16} color={colors.muted} />
          </Pressable>}
          <Text accessibilityRole="header" style={styles.section}>Chats</Text>
          {!chats ? <ServeLoader accessibilityLabel="Loading chats" style={{ marginTop: space.lg }} />
            : chats.length ? chats.map(chat => <ChatRow key={chat.id} chat={chat} onPress={() => open(chat)} />)
            : <Text style={styles.nothing}>No chats yet. Yours, and the ones people share with this project, will be here.</Text>}
        </View>
        {beside ? <View testID="project-beside" style={styles.beside}><ProjectDetails key={project.id} account={account} project={project} onChange={changed} /></View> : null}
      </ScrollView>}
    {details && !beside && !preview ? <ProjectDetailsPanel key={project.id} account={account} project={project} onChange={changed} onClose={() => setDetails(false)} /> : null}
  </View>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  headerRight: { paddingRight: space.side },
  error: { ...typography.caption, color: colors.red, marginHorizontal: space.side, marginVertical: space.sm },
  page: { alignItems: "center", paddingTop: space.md, paddingBottom: space.xxl },
  pageWide: { paddingTop: space.xxl },
  column: { width: "100%", maxWidth: 768 },
  pageBeside: { flexDirection: "row", alignItems: "flex-start", justifyContent: "center", gap: space.xl, paddingHorizontal: space.side },
  columnBeside: { flex: 1, minWidth: 0 },
  beside: { width: 300 },
  details: { minHeight: 44, marginTop: space.sm, marginHorizontal: space.side, paddingVertical: space.xs, flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.sm },
  detailsCopy: { flex: 1, minWidth: 0 },
  detailsLabel: { ...typography.bodyStrong, color: colors.ink },
  detailsSummary: { ...typography.caption, color: colors.muted },
  pressed: { backgroundColor: colors.surface },
  description: { ...typography.body, color: colors.muted, paddingHorizontal: space.side, marginBottom: space.md },
  section: { ...typography.label, color: colors.muted, paddingHorizontal: space.side, marginTop: space.lg, marginBottom: space.xxs },
  nothing: { ...typography.body, color: colors.muted, paddingHorizontal: space.side, paddingVertical: space.sm },
}));
