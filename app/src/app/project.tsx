import { useCallback, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Button } from "../components/Button";
import { ChatMarks, chatPeople } from "../components/ChatMark";
import { Documents } from "../components/Documents";
import { IssueBoard } from "../components/IssueBoard";
import { LivePreview } from "../components/LivePreview";
import { LogView } from "../components/LogView";
import { StartChat } from "../components/NewChat";
import { ServeLoader } from "../components/ServeLoader";
import { openingChat } from "../lib/chat-cache";
import { useChatLists } from "../lib/chats-store";
import { useWideLayout } from "../lib/layout";
import { openNewChat } from "../lib/new-chat";
import { rememberProject, useProjects } from "../lib/projects-store";
import { api, ServerError, type Chat, type Project } from "../lib/server";
import { useSession } from "../lib/session";
import { chatLine, chatMark, chatTitle, markWords, projectChats } from "../lib/sidebar-chats";
import { createThemedStyles, space, typography } from "../lib/theme";
import { shortTime } from "../lib/time-label";

// One project: a box that starts a chat in it, and its chats. Its app, running from the server's own checkout of main
// (docs/live-prototyping.md#preview-of-local-main), is one press away. ?tab= and ?page= open the app, or what links
// from before open: the project's documents, issues and log.
const PARTS = ["preview", "documents", "issues", "log"] as const;
type Part = typeof PARTS[number];

export default function ProjectScreen() {
  const styles = useStyles();
  const { account } = useSession();
  const wide = useWideLayout();
  const { id, tab, page: docPage } = useLocalSearchParams<{ id: string; tab?: string; page?: string }>();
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
  if (!account) return null;
  if (!project) return <View style={styles.root}><Stack.Screen options={{ title: "Project", headerRight: undefined }} />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : <ServeLoader style={{ marginTop: space.xxl }} />}
  </View>;

  const part: Part | null = PARTS.find(p => p === tab) ?? (docPage ? "documents" : null);
  const hasApp = !!project.live || !!loaded?.hasPreview;
  const seeApp = () => project.live ? router.setParams({ tab: "preview" }) : router.push({ pathname: "/app-preview", params: { id: project.id } });
  const header = part ? <Button testID="project-chats" label="Show chats" kind="secondary" compact onPress={() => router.setParams({ tab: undefined, page: undefined })} />
    : hasApp ? <Button testID="project-app" label="See the app" kind="secondary" compact onPress={seeApp} /> : null;
  const chats = lists && projectChats(lists.mine, lists.others, project.id);
  const open = (chat: Chat) => {
    openingChat(account, chat.id, chat.readOnly === true);
    router.push({ pathname: "/chat/[id]", params: { id: chat.id, title: chat.title, ...(chat.readOnly ? { readOnly: "1", author: chat.author?.name ?? "" } : { mine: "1" }) } });
  };
  return <View style={styles.root}>
    <Stack.Screen options={{ title: project.name, headerRight: header ? () => <View style={styles.headerRight}>{header}</View> : undefined }} />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {part === "documents" ? <Documents key={project.id} account={account} projectId={project.id} />
      : part === "log" ? <LogView key={project.id} account={account} params={{ project: project.id }} fixed />
      : part === "issues" ? <IssueBoard key={project.id} account={account} project={project} />
      : part === "preview" ? (project.live
        // Something said about the app becomes a new chat in this project, written out and waiting to be sent.
        ? <LivePreview key={project.id} account={account} projectId={project.id} stacked={!wide} readOnly={false} onAsk={text => openNewChat(account, { projectId: project.id }, {}, text)} />
        : <Text style={styles.nothing}>This project doesn't say how to run its app.</Text>)
      : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, wide && styles.pageWide]}>
        <View style={styles.column}>
          {project.description ? <Text style={styles.description}>{project.description}</Text> : null}
          <StartChat key={project.id} placeholder={`Start a chat in ${project.name}`} draftKey={`project:${project.id}`} choice={project.id} />
          <Text accessibilityRole="header" style={styles.section}>Chats</Text>
          {!chats ? <ServeLoader accessibilityLabel="Loading chats" style={{ marginTop: space.lg }} />
            : chats.length ? chats.map(chat => <ChatRow key={chat.id} chat={chat} onPress={() => open(chat)} />)
            : <Text style={styles.nothing}>No chats yet. Yours, and the ones people share with this project, will be here.</Text>}
        </View>
      </ScrollView>}
  </View>;
}

function ChatRow({ chat, onPress }: { chat: Chat; onPress: () => void }) {
  const styles = useStyles();
  const mark = chatMark(chat), title = chatTitle(chat), people = chatPeople(chat), line = chatLine(chat), unread = mark === "unread";
  return <Pressable testID={`project-chat-${chat.id}`} accessibilityRole="button" onPress={onPress}
    accessibilityLabel={`${title}${mark ? `, ${markWords[mark]}` : ""}${people.length ? `, with ${people.map(p => p.name).join(", ")}` : ""}${line ? `. ${line}` : ""}`}
    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
    <View style={styles.copy}>
      <Text style={[styles.title, unread && styles.titleUnread]}>{title}</Text>
      {line ? <Text numberOfLines={1} style={styles.line}>{line}</Text> : null}
    </View>
    <View style={styles.end}>
      <Text style={styles.when}>{shortTime(chat.updatedAt)}</Text>
      <View style={styles.marks}><ChatMarks chat={chat} /></View>
    </View>
  </Pressable>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  headerRight: { paddingRight: space.side },
  error: { ...typography.caption, color: colors.red, marginHorizontal: space.side, marginVertical: space.sm },
  page: { alignItems: "center", paddingTop: space.md, paddingBottom: space.xxl },
  pageWide: { paddingTop: space.xxl },
  column: { width: "100%", maxWidth: 768 },
  description: { ...typography.body, color: colors.muted, paddingHorizontal: space.side, marginBottom: space.md },
  section: { ...typography.label, color: colors.muted, paddingHorizontal: space.side, marginTop: space.lg, marginBottom: space.xxs },
  nothing: { ...typography.body, color: colors.muted, paddingHorizontal: space.side, paddingVertical: space.sm },
  row: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, marginHorizontal: space.side, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowPressed: { backgroundColor: colors.surface },
  copy: { flex: 1, minWidth: 0 },
  title: { ...typography.body, color: colors.ink },
  titleUnread: { ...typography.bodyStrong },
  line: { ...typography.caption, color: colors.muted, marginTop: space.xxs },
  end: { alignItems: "flex-end", gap: space.xxs },
  when: { ...typography.meta, color: colors.muted },
  marks: { minHeight: 18, flexDirection: "row", alignItems: "center", gap: space.xxs },
}));
