import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openingChat } from "../lib/chat-cache";
import { loadChats, useChatLists } from "../lib/chats-store";
import { useFeatures } from "../lib/features";
import { useLiveUnread } from "../lib/live";
import { pickable } from "../lib/new-chat-choice";
import { refreshProjects, useProjects, useProjectsAnswered } from "../lib/projects-store";
import type { Chat } from "../lib/server";
import { useSession } from "../lib/session";
import { sidebarChats, waitingChats } from "../lib/sidebar-chats";
import { createThemedStyles, pressedDim, radius, space, typography, useTheme } from "../lib/theme";
import { useWaitingNewChats } from "../lib/use-offline-sends";
import { AppIcon, type AppIconName } from "./AppIcon";
import { BallRefreshControl } from "./BallRefreshControl";
import { IconButton } from "./Button";
import { ChatRow } from "./ChatRow";
import { EmailNudge } from "./EmailNudge";
import { Avatar } from "./Messaging";
import { NewProjectDialog } from "./NewProjectDialog";
import { Omnibar } from "./Omnibar";
import { ServeLoader } from "./ServeLoader";

// The phone's first screen: what the sidebar lists on a wide window. Everything else is a press from its top, and
// every page below it has Back, so there is no tab bar.
export function PhoneHome() {
  const styles = useStyles();
  const { account } = useSession();
  const features = useFeatures(), unread = useLiveUnread(), insets = useSafeAreaInsets();
  const projects = useProjects(), projectsAnswered = useProjectsAnswered(), lists = useChatLists(), waitingNew = useWaitingNewChats(account);
  const [naming, setNaming] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  if (!account) return null;
  const waiting = waitingChats(waitingNew, lists?.mine ?? [], projects?.list ?? []);
  const chats = lists ? sidebarChats(lists.mine, lists.others) : null;
  const open = (chat: Chat) => {
    openingChat(account, chat.id);
    router.push({ pathname: "/chat/[id]", params: { id: chat.id, title: chat.title, ...(chat.readOnly ? { readOnly: "1", author: chat.author?.name ?? "" } : { mine: "1" }) } });
  };
  const refresh = async () => {
    setRefreshing(true);
    try { await Promise.all([loadChats(account), refreshProjects(account)]); } catch { /* The bar at the top says the server can't be reached. */ } finally { setRefreshing(false); }
  };
  return <View style={styles.root}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.team}>{account.serverName}</Text>
      <Omnibar variant="icon" />
      {features.people ? <IconButton testID="open-people" icon="people" label="People" size={22} onPress={() => router.push("/members")} /> : null}
      <Pressable testID="open-you" accessibilityRole="button" accessibilityLabel={`${account.user.name}, your profile and settings`} onPress={() => router.push("/you")} style={({ pressed }) => [styles.you, pressed && pressedDim]}>
        <Avatar name={account.user.name} userId={account.user.id} size={28} />
      </Pressable>
    </View>
    <ScrollView style={styles.scroll} contentContainerStyle={{ paddingBottom: insets.bottom + NEW_CHAT_ROOM }} refreshControl={<BallRefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
      <EmailNudge />
      <Section title="Projects" action={<IconButton icon="plus" label="New project" size={20} onPress={() => setNaming(true)} />}>
        {pickable(projects).map(p => <Place key={p.id} icon="project" label={p.name} href={{ pathname: "/project", params: { id: p.id } }} />)}
        {projectsAnswered && !pickable(projects).length ? <Text style={styles.nothing}>Your projects will be here</Text> : null}
      </Section>
      {/* Where a server still has them. */}
      {features.channels || features.directMessages ? <Section title="Conversations">
        {features.channels ? <Place icon="hash" label="Channels" count={unread.channels} href="/channels" /> : null}
        {features.directMessages ? <Place icon="chat" label="Direct messages" count={unread.messages} href="/messages" /> : null}
      </Section> : null}
      <Section title="Chats">
        {waiting.map(chat => <ChatRow key={chat.id} chat={chat} waiting onPress={() => open(chat)} />)}
        {chats ? chats.shown.map(chat => <ChatRow key={chat.id} chat={chat} onPress={() => open(chat)} />) : <ServeLoader accessibilityLabel="Loading chats" style={styles.loading} />}
        {chats && !chats.shown.length && !waiting.length ? <Text style={styles.nothing}>Your chats will be here</Text> : null}
        {/* The whole list, with other people's, the archived ones, and archiving and deleting. */}
        {chats && (chats.shown.length || chats.more) ? <Place label="All chats" href="/chats" /> : null}
      </Section>
    </ScrollView>
    <NewChatButton bottom={insets.bottom + space.lg} />
    <NewProjectDialog visible={naming} onClose={() => setNaming(false)} onCreated={id => router.push({ pathname: "/project", params: { id } })} />
  </View>;
}

// Room under the last row, so the button over the list never covers it.
const NEW_CHAT_ROOM = 96;

function NewChatButton({ bottom }: { bottom: number }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <Pressable testID="new-chat" accessibilityRole="button" onPress={() => router.push("/new")} style={({ pressed }) => [styles.newChat, { bottom }, pressed && pressedDim]}>
    <AppIcon name="compose" size={20} color={colors.onPrimary} />
    <Text style={styles.newChatText}>New chat</Text>
  </Pressable>;
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.section}>
    <View style={styles.sectionHead}><Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>{action}</View>
    {children}
  </View>;
}

function Place({ icon, label, count = 0, href }: { icon?: AppIconName; label: string; count?: number; href: Href }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count} unread` : label} onPress={() => router.push(href)} style={({ pressed }) => [styles.place, pressed && styles.pressed]}>
    {icon ? <AppIcon name={icon} size={20} color={colors.ink} /> : null}
    <Text style={[styles.placeText, count > 0 && styles.placeUnread]}>{label}</Text>
    {count ? <View style={styles.dot} /> : null}
    <AppIcon name="chevronRight" size={16} color={colors.muted} />
  </Pressable>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { minHeight: 56, flexDirection: "row", alignItems: "center", paddingLeft: space.side, paddingRight: space.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  team: { ...typography.heading, color: colors.ink, flex: 1, minWidth: 0 },
  you: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  scroll: { flex: 1 },
  section: { marginTop: space.xs },
  sectionHead: { minHeight: 44, flexDirection: "row", alignItems: "center", paddingLeft: space.side, paddingRight: space.xs },
  sectionTitle: { ...typography.label, color: colors.muted, flex: 1, minWidth: 0 },
  place: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.side },
  pressed: { backgroundColor: colors.surface },
  placeText: { ...typography.body, color: colors.ink, flex: 1, minWidth: 0 },
  placeUnread: { ...typography.bodyStrong },
  dot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.primary },
  nothing: { ...typography.body, color: colors.muted, paddingHorizontal: space.side, paddingVertical: space.xs },
  loading: { marginTop: space.lg },
  newChat: { position: "absolute", right: space.side, minHeight: 52, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: colors.primary, boxShadow: `0 4px 16px ${colors.scrim}` },
  newChatText: { ...typography.bodyStrong, color: colors.onPrimary },
}));
