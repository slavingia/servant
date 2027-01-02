import { useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, type PressableStateCallbackType } from "react-native";
import { router, useGlobalSearchParams, usePathname, type Href } from "expo-router";
import type { Chat } from "../lib/server";
import { isDesktop } from "../lib/desktop";
import { useLiveConnection } from "../lib/live";
import { refreshProjects, useProjects, useProjectsAnswered } from "../lib/projects-store";
import { useChatLists } from "../lib/chats-store";
import { chatMark, chatTitle, markWords, sidebarChats } from "../lib/sidebar-chats";
import { openingChat } from "../lib/chat-cache";
import { useSession } from "../lib/session";
import { listEdges, NO_EDGES, sameEdges } from "../lib/list-edges";
import { hideSidebar, useSidebarHidden } from "../lib/sidebar-hidden";
import { useSessionExpiry } from "../lib/session-expiry";
import { radius, space, typography, useTheme, createThemedStyles } from "../lib/theme";
import { AppIcon, type AppIconName } from "./AppIcon";
import { IconButton } from "./Button";
import { ChatMarks, chatPeople } from "./ChatMark";
import { Avatar } from "./Messaging";
import { NewProjectDialog } from "./NewProjectDialog";
import { ServerSwitcher } from "./ServerSwitcher";
import { Omnibar } from "./Omnibar";
import { EmailNudge } from "./EmailNudge";
import { SidebarRowsSkeleton } from "./HomeSkeleton";

export const SIDEBAR_WIDTH = 264;
/** What is left of it when it is put away. */
export const SIDEBAR_RAIL = 52;

// Top-level destinations live in tabs; everything else is pushed on the stack.
const TAB_PATHS = ["/agent", "/members", "/you"];

// Sidebar links swap the main pane rather than build a back stack.
function go(pathname: string, href: Href) {
  const target = typeof href === "string" ? href : href.pathname;
  if (TAB_PATHS.includes(target)) router.dismissTo(href);
  else if (TAB_PATHS.includes(pathname) || pathname === "/") router.push(href);
  else router.replace(href);
}

const hovered = (state: PressableStateCallbackType) => (state as PressableStateCallbackType & { hovered?: boolean }).hovered || state.pressed;

// Electron drag regions; buttons inside one must opt back out to stay clickable.
const drag = { dataSet: { servantDrag: "on" } } as object;

// A connection that drops and is back within a few seconds is not news: most are. Only one that stays down is named.
const RECONNECTING_AFTER_MS = 5000;
function useLongAway(here: boolean) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (here) return;
    const timer = setTimeout(() => setAway(true), RECONNECTING_AFTER_MS);
    return () => { clearTimeout(timer); setAway(false); };
  }, [here]);
  return away && !here;
}

// What you can do, then your projects and your chats, then the people and you. Everything else a server has is on your
// own page and in search.
export function Sidebar() {
  const styles = useStyles();
  const { account } = useSession();
  const { connected, unreachable } = useLiveConnection();
  const { expired: sessionExpired } = useSessionExpiry();
  // While the app is opening it has not connected yet, and saying so flashed under the name on every launch.
  const [met, setMet] = useState(false);
  if (connected && !met) setMet(true);
  const here = connected || (!met && !unreachable && !sessionExpired);
  const away = useLongAway(here);
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ id?: string }>();
  const chatId = pathname.startsWith("/chat/") ? pathname.slice(6) : pathname === "/files" ? params.id : undefined;
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [chatsOpen, setChatsOpen] = useState(true);
  const [naming, setNaming] = useState(false);
  // Rows scrolled past an end of the list go under a line drawn there (list-edges.ts). The state is set only when
  // an end gains or loses rows, so scrolling itself draws nothing again.
  const scrolled = useRef({ offset: 0, viewport: 0, content: 0, edges: NO_EDGES });
  const [edges, setEdges] = useState(NO_EDGES);
  const measured = (change: { offset?: number; viewport?: number; content?: number }) => {
    const list = Object.assign(scrolled.current, change);
    const now = listEdges(list.offset, list.viewport, list.content);
    if (sameEdges(list.edges, now)) return;
    list.edges = now;
    setEdges(now);
  };
  // Projects change rarely: re-read the list as you move around rather than on a timer.
  const projects = useProjects();
  const projectsAnswered = useProjectsAnswered();
  const lists = useChatLists();
  useEffect(() => { if (account) void refreshProjects(account); }, [pathname, account]);
  const put = useSidebarHidden();
  if (!account) return null;

  const chats = lists ? sidebarChats(lists.mine, lists.others, chatId) : null;
  const openChat = (chat: Chat) => {
    openingChat(account, chat.id);
    go(pathname, { pathname: "/chat/[id]", params: { id: chat.id, title: chat.title, ...(chat.readOnly ? { readOnly: "1", author: chat.author?.name ?? "" } : { mine: "1" }) } });
  };

  return (<>
    {put ? <View testID="sidebar-rail" style={styles.rail}>
      {isDesktop() ? <View {...drag} style={styles.titlebar} /> : null}
      <IconButton testID="sidebar-show" icon="sidebar" label="Show sidebar" onPress={() => hideSidebar(false)} />
      <IconButton icon="compose" label="New chat" onPress={() => go(pathname, "/agent")} />
    </View> : null}
    {/* Put away it is only out of sight: search still opens with its keys, and it comes back as it was. */}
    <View style={[styles.root, put && styles.put]}>
      {isDesktop() ? <View {...drag} style={styles.titlebar} /> : null}
      <View style={[styles.workspace, !isDesktop() && styles.workspaceBrowser]}>
        <View style={styles.server}><ServerSwitcher sidebar /></View>
        <IconButton testID="sidebar-hide" icon="sidebar" label="Hide sidebar" onPress={() => hideSidebar(true)} />
      </View>
      <View style={styles.start}>
        <NavItem icon="compose" label="New chat" selected={pathname === "/agent" || pathname === "/"} onPress={() => go(pathname, "/agent")} />
        <Omnibar variant="sidebar" />
      </View>
      <View style={[styles.list, edges.above && styles.rowsAbove, edges.below && styles.rowsBelow]}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} scrollEventThrottle={16}
        onScroll={event => measured({ offset: event.nativeEvent.contentOffset.y })}
        onLayout={event => measured({ viewport: event.nativeEvent.layout.height })}
        onContentSizeChange={(_width, height) => measured({ content: height })}>
        <EmailNudge compact />
        <Section title="Projects" open={projectsOpen} onToggle={() => setProjectsOpen(v => !v)} addLabel="New project" onAdd={() => setNaming(true)}>
          {/* One row holds the place of the first project, or of "New project", until the first word on the projects is
              in, as the launch screen draws it. With no row here the chats moved down when it arrived. */}
          {!projectsAnswered ? <SidebarRowsSkeleton label="Loading projects" count={1} /> : null}
          {projects?.list.map(p => <NavItem key={p.id} icon="project" label={p.name} selected={pathname === "/project" && params.id === p.id} onPress={() => go(pathname, { pathname: "/project", params: { id: p.id, tab: undefined, page: undefined } })} />)}
          {projects && !projects.list.length ? <NavItem quiet icon="plus" label="New project" onPress={() => setNaming(true)} /> : null}
        </Section>

        <Section title="Chats" open={chatsOpen} onToggle={() => setChatsOpen(v => !v)}>
          {chats ? chats.shown.map(chat => <ChatItem key={chat.id} chat={chat} selected={chat.id === chatId} onPress={() => openChat(chat)} />) : <SidebarRowsSkeleton label="Loading chats" glyph={false} />}
          {chats?.more ? <NavItem quiet label="Show more" selected={pathname === "/chats"} onPress={() => go(pathname, "/chats")} /> : null}
          {chats && !chats.shown.length && !chats.more ? <Text style={styles.nothing}>Your chats will be here</Text> : null}
        </Section>
      </ScrollView>
      </View>
      <View style={styles.foot}>
        <NavItem icon="people" label="People" selected={pathname === "/members" || pathname === "/invite" || pathname.startsWith("/person/")} onPress={() => go(pathname, "/members")} />
        <Pressable accessibilityRole="button" accessibilityLabel={`${account.user.name}, your profile and settings`} aria-current={pathname === "/you" ? "page" : undefined} onPress={() => go(pathname, "/you")}
          style={state => [styles.item, styles.you, hovered(state) && styles.hovered, YOUR_PAGES.includes(pathname) && styles.selected]}>
          <View style={styles.itemIcon}><Avatar name={account.user.name} userId={account.user.id} size={20} /></View>
          <Text style={[styles.itemLabel, YOUR_PAGES.includes(pathname) && styles.selectedLabel]}>{account.user.name}</Text>
          {sessionExpired || away ? <Text accessibilityLiveRegion="polite" style={styles.state}>{sessionExpired ? "Session ended" : "Reconnecting…"}</Text> : null}
        </Pressable>
      </View>
      <NewProjectDialog visible={naming} onClose={() => setNaming(false)} onCreated={id => go(pathname, { pathname: "/project", params: { id } })} />
    </View>
  </>);
}

const YOUR_PAGES = ["/you", "/notifications", "/usage", "/entitlements", "/connections", "/access-tokens"];

function Section({ title, open, onToggle, addLabel, onAdd, children }: { title: string; open: boolean; onToggle: () => void; addLabel?: string; onAdd?: () => void; children: ReactNode }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} aria-expanded={open} onPress={onToggle} style={state => [styles.sectionToggle, hovered(state) && styles.hovered]}>
          <Text style={styles.sectionTitle}>{title}</Text>
          {open ? null : <AppIcon name="chevronRight" size={12} strokeWidth={2.2} color={colors.muted} />}
        </Pressable>
        {onAdd ? <Pressable accessibilityRole="button" accessibilityLabel={addLabel} onPress={onAdd} style={state => [styles.sectionAdd, hovered(state) && styles.hovered]}>
          <AppIcon name="plus" size={16} color={colors.muted} />
        </Pressable> : null}
      </View>
      {open ? children : null}
    </View>
  );
}

function NavItem({ icon, label, selected = false, quiet = false, onPress }: { icon?: AppIconName; label: string; selected?: boolean; quiet?: boolean; onPress: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} aria-current={selected ? "page" : undefined} onPress={onPress}
      style={state => [styles.item, hovered(state) && styles.hovered, selected && styles.selected]}>
      {icon ? <View style={styles.itemIcon}><AppIcon name={icon} size={18} color={selected ? colors.blueDark : quiet ? colors.muted : colors.ink} /></View> : null}
      <Text style={[styles.itemLabel, quiet && styles.quietLabel, selected && styles.selectedLabel]}>{label}</Text>
    </Pressable>
  );
}

// One chat: its name on one line (the whole name is its heading once it is open), one mark, and who else is in it.
function ChatItem({ chat, selected, onPress }: { chat: Chat; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  const mark = chatMark(chat), title = chatTitle(chat), people = chatPeople(chat);
  return (
    <Pressable testID={`sidebar-chat-${chat.id}`} accessibilityRole="button" accessibilityLabel={`${title}${mark ? `, ${markWords[mark]}` : ""}${people.length ? `, with ${people.map(p => p.name).join(", ")}` : ""}`}
      accessibilityState={{ selected }} aria-current={selected ? "page" : undefined} onPress={onPress}
      style={state => [styles.item, hovered(state) && styles.hovered, selected && styles.selected]}>
      <Text numberOfLines={1} style={[styles.itemLabel, mark === "unread" && styles.unreadLabel, selected && styles.selectedLabel]}>{title}</Text>
      <ChatMarks chat={chat} />
    </Pressable>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { width: SIDEBAR_WIDTH, flexShrink: 0, backgroundColor: colors.surface, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line },
  put: { display: "none" },
  rail: { width: SIDEBAR_RAIL, flexShrink: 0, alignItems: "center", paddingTop: space.xxs, backgroundColor: colors.surface, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line },
  server: { flex: 1, minWidth: 0 },
  // Clears the inset macOS traffic lights and doubles as the window drag handle.
  titlebar: { height: 38 },
  workspace: { flexDirection: "row", alignItems: "center", paddingLeft: space.md, paddingRight: space.xxs },
  workspaceBrowser: { paddingTop: space.xxs },
  start: { paddingHorizontal: space.xs, paddingBottom: space.xs },
  // The list's frame: a line at an end that has rows past it. The lines are always there and only take a color,
  // so the list does not move by a point when one appears.
  list: { flex: 1, minHeight: 0, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "transparent" },
  rowsAbove: { borderTopColor: colors.line },
  rowsBelow: { borderBottomColor: colors.line },
  // In a browser the list's scrollbar is the theme's own quiet gray with no track, not the system's.
  scroll: { flex: 1, ...(Platform.OS === "web" ? { scrollbarColor: `${colors.borderStrong} transparent` } as object : {}) },
  scrollContent: { paddingHorizontal: space.xs, paddingBottom: space.md },
  item: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.xs, borderRadius: radius.sm },
  hovered: { backgroundColor: colors.subtle },
  selected: { backgroundColor: colors.blueSoft },
  itemIcon: { width: 20, alignItems: "center", justifyContent: "center" },
  itemLabel: { ...typography.body, color: colors.ink, flex: 1, minWidth: 0 },
  quietLabel: { color: colors.muted },
  unreadLabel: { fontWeight: "600" },
  selectedLabel: { fontWeight: "600", color: colors.blueDark },
  nothing: { ...typography.caption, color: colors.muted, paddingHorizontal: space.xs, paddingVertical: space.xxs },
  section: { marginTop: space.md },
  sectionHeader: { flexDirection: "row", alignItems: "center", marginBottom: 2 },
  sectionToggle: { flex: 1, minHeight: 26, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.xs, borderRadius: radius.sm },
  sectionTitle: { ...typography.label, color: colors.muted },
  sectionAdd: { width: 26, height: 26, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  foot: { padding: space.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  you: { minHeight: 36 },
  state: { ...typography.meta, color: colors.muted },
}));
