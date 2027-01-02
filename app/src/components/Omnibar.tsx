import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { router, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type Account, type Person } from "../lib/server";
import { useSession } from "../lib/session";
import { useChatLists } from "../lib/chats-store";
import { useProjects } from "../lib/projects-store";
import { foundChats, matchesQuery, omnibarShortcuts } from "../lib/omnibar";
import { radius, space, typography, useTheme, createThemedStyles, linkUnderline, nameDirection, pressedDim } from "../lib/theme";
import { IconButton } from "./Button";
import { AppIcon, type AppIconName } from "./AppIcon";
import { Avatar } from "./Messaging";

type Result = { id: string; title: string; detail: string; icon: AppIconName; href: Href; /** Draws their picture instead of the icon. */ person?: string };
type Row = { kind: "heading"; id: string; title: string } | { kind: "result"; id: string; result: Result; index: number };

// Search: a row in the wide layout's sidebar, and an icon at the top of the phone's first screen. It looks through what
// the app already has (your chats, the ones shared with you, projects, people and pages), so it answers as you type.
export function Omnibar({ variant }: { variant: "sidebar" | "icon" }) {
  const { account } = useSession();
  return account ? <SearchBar account={account} variant={variant} /> : null;
}

function SearchBar({ account, variant }: { account: Account; variant: "sidebar" | "icon" }) {
  const styles = useStyles();
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const mobile = width < 600;
  const lists = useChatLists(), projects = useProjects();
  const [people, setPeople] = useState<Person[]>([]);
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const list = useRef<FlatList<Row>>(null);
  const words = query.trim();

  const open = useCallback(() => { setQuery(""); setActive(0); setVisible(true); }, []);
  const close = useCallback(() => {
    setVisible(false);
    Keyboard.dismiss();
    if (Platform.OS === "web") trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const handle = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (visible) input.current?.focus(); else open();
      } else if (visible && event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [close, open, visible]);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    // Who is on the server is asked for when search opens. Without an answer the rest is still found.
    api.people(account).then(found => { if (live) setPeople(found.people); }, () => {});
    return () => { live = false; };
  }, [account, visible]);

  const groups = useMemo((): { title: string; items: Result[] }[] => {
    const named = new Map(projects?.list.map(p => [p.id, p.name]));
    const chats = lists ? foundChats(lists, words).map(({ chat, title, detail }): Result => ({
      id: `chat:${chat.id}`, title, detail: detail || (chat.projectId && named.get(chat.projectId)) || "", icon: "chat",
      href: { pathname: "/chat/[id]", params: { id: chat.id, title: chat.title, ...(chat.readOnly ? { readOnly: "1", author: chat.author?.name ?? "" } : { mine: "1" }) } },
    })) : [];
    const pages = omnibarShortcuts(words, account.user.role === "owner").map((page): Result => ({ id: `page:${page.id}`, title: page.title, detail: page.detail, icon: page.icon as AppIconName, href: page.path as Href }));
    if (!words) return [{ title: "Recent chats", items: chats }, { title: "Go to", items: pages.slice(0, 3) }];
    return [
      { title: "Chats", items: chats },
      { title: "Projects", items: (projects?.list ?? []).filter(p => matchesQuery(words, p.name)).map(p => ({ id: `project:${p.id}`, title: p.name, detail: "", icon: "project", href: { pathname: "/project", params: { id: p.id } } })) },
      { title: "People", items: people.filter(p => matchesQuery(words, p.name)).slice(0, 6).map(p => ({ id: `person:${p.id}`, title: p.name, detail: p.jobRole?.label ?? "", icon: "user", person: p.id, href: { pathname: "/person/[id]", params: { id: p.id } } })) },
      { title: "Go to", items: pages },
    ];
  }, [account.user.role, lists, people, projects, words]);
  const results = groups.flatMap(group => group.items);
  const selected = Math.min(active, Math.max(0, results.length - 1));
  let index = 0;
  const rows: Row[] = groups.flatMap(group => group.items.length ? [
    { kind: "heading" as const, id: `heading:${group.title}`, title: group.title },
    ...group.items.map(result => ({ kind: "result" as const, id: result.id, result, index: index++ })),
  ] : []);

  const activate = (result: Result) => { close(); router.push(result.href); };
  const move = (delta: number) => {
    if (!results.length) return;
    const next = (selected + delta + results.length) % results.length;
    setActive(next);
    const rowIndex = rows.findIndex(row => row.kind === "result" && row.index === next);
    list.current?.scrollToIndex({ index: rowIndex, viewPosition: 0.5, animated: false });
  };

  return <>
    {variant === "sidebar" ? <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel="Search Servant" accessibilityHint="Find chats, projects, people and pages" accessibilityState={{ expanded: visible }} aria-expanded={visible} onPress={open}
      style={state => [styles.sidebarTrigger, ((state as { hovered?: boolean }).hovered || state.pressed) && styles.sidebarTriggerHovered]}>
      <View style={styles.sidebarIcon}><AppIcon name="search" color={colors.ink} size={18} /></View>
      <Text style={styles.sidebarPlaceholder}>Search</Text>
      <Text style={styles.sidebarShortcut}>⌘K</Text>
    </Pressable> : variant === "icon" ? <IconButton testID="open-search" icon="search" label="Search" size={22} onPress={open} /> : null}
    {/* No fade: search is opened from the keyboard (Cmd K) many times a day, and anything that plays each time makes
        it feel slow. It is there the moment it is asked for. */}
    <Modal transparent visible={visible} animationType="none" onRequestClose={close} onShow={() => input.current?.focus()}>
      {visible && mobile ? <StatusBar style={scheme === "dark" ? "light" : "dark"} /> : null}
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.modalRoot}>
        <View style={[styles.overlay, mobile && styles.mobileOverlay, { paddingTop: insets.top + (mobile ? 0 : variant === "sidebar" ? 96 : space.sm), paddingBottom: mobile ? 0 : Math.max(insets.bottom, space.sm) }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close search" onPress={close} style={StyleSheet.absoluteFill} />
          <View style={[styles.panel, mobile && styles.mobilePanel]} accessibilityViewIsModal>
            <View style={styles.searchRow}>
              <AppIcon name="search" color={colors.muted} size={20} />
              <TextInput ref={input} accessibilityLabel="Search chats, projects and people" placeholder="Search" placeholderTextColor={colors.muted} value={query} maxLength={100} autoFocus autoCapitalize="none" autoCorrect={false} returnKeyType="search" blurOnSubmit={false}
                {...(Platform.OS === "web" ? { role: "combobox" as const, "aria-controls": "servant-search-results", "aria-expanded": true, "aria-autocomplete": "list", "aria-activedescendant": results[selected] ? `omnibar-${results[selected].id}` : undefined } : {})}
                onChangeText={value => { setQuery(value); setActive(0); }}
                onKeyPress={event => {
                  if (event.nativeEvent.key === "ArrowDown") { event.preventDefault(); move(1); }
                  if (event.nativeEvent.key === "ArrowUp") { event.preventDefault(); move(-1); }
                }}
                onSubmitEditing={() => { if (results[selected]) activate(results[selected]); }}
                style={styles.input} />
              <Pressable accessibilityRole="button" onPress={close} style={({ pressed }) => [styles.cancel, pressed && pressedDim]}><Text style={styles.cancelText}>Cancel</Text></Pressable>
            </View>
            <FlatList ref={list} nativeID="servant-search-results" accessibilityRole={Platform.OS === "web" ? "listbox" : undefined} accessibilityLabel="Search results" data={rows} keyExtractor={row => row.id} extraData={selected} keyboardShouldPersistTaps="handled" style={[styles.results, mobile && styles.mobileResults]} contentContainerStyle={styles.resultContent}
              onScrollToIndexFailed={info => list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false })}
              ListEmptyComponent={<View style={styles.empty}><Text accessibilityRole="header" style={styles.emptyTitle}>{lists === null ? "Loading…" : "No matches"}</Text></View>}
              renderItem={({ item }) => item.kind === "heading" ? <Text accessibilityRole="header" style={styles.groupTitle}>{item.title}</Text> :
                <Pressable nativeID={`omnibar-${item.result.id}`} accessibilityRole={Platform.OS === "web" ? "option" : "button"} accessibilityLabel={[item.result.title, item.result.detail].filter(Boolean).join(". ")} accessibilityState={{ selected: item.index === selected }} aria-selected={item.index === selected}
                  onPress={() => activate(item.result)} onHoverIn={() => setActive(item.index)}
                  style={({ pressed }) => [styles.result, item.index === selected && styles.resultSelected, pressed && styles.resultPressed]}>
                  <View style={styles.glyph}>{item.result.person ? <Avatar name={item.result.title} userId={item.result.person} size={28} /> : <AppIcon name={item.result.icon} size={20} color={colors.muted} />}</View>
                  <View style={styles.resultCopy}><Text style={styles.resultTitle}>{item.result.title}</Text>{item.result.detail ? <Text style={styles.resultDetail}>{item.result.detail}</Text> : null}</View>
                </Pressable>} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  // A row like the others in the sidebar (Sidebar.tsx `item`).
  sidebarTrigger: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.xs, borderRadius: radius.sm },
  sidebarTriggerHovered: { backgroundColor: colors.subtle },
  sidebarIcon: { width: 20, alignItems: "center", justifyContent: "center" },
  sidebarPlaceholder: { ...typography.body, color: colors.ink, flex: 1, minWidth: 0 },
  sidebarShortcut: { ...typography.meta, color: colors.muted },
  modalRoot: { flex: 1 },
  overlay: { flex: 1, paddingHorizontal: space.sm, alignItems: "center", backgroundColor: colors.scrim },
  mobileOverlay: { paddingHorizontal: 0, backgroundColor: colors.background },
  mobilePanel: { flex: 1, borderRadius: 0 },
  mobileResults: { flex: 1 },
  panel: { width: "100%", maxWidth: 760, maxHeight: "100%", flexShrink: 1, borderRadius: radius.lg, backgroundColor: colors.background, overflow: "hidden" },
  searchRow: { minHeight: 56, paddingLeft: space.md, paddingRight: space.xs, flexDirection: "row", alignItems: "center", gap: space.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  // Room on each side and a rounded corner, so the browser's focus ring does not touch the words.
  input: { ...typography.typed, color: colors.ink, flex: 1, minWidth: 0, minHeight: 48, paddingVertical: space.xs, paddingHorizontal: space.xs, borderRadius: radius.sm },
  cancel: { minHeight: 44, paddingHorizontal: space.sm, justifyContent: "center" },
  cancelText: { ...typography.label, color: colors.blue, ...linkUnderline },
  results: { flexShrink: 1 },
  resultContent: { paddingBottom: space.sm },
  groupTitle: { ...typography.label, color: colors.muted, paddingHorizontal: space.md, paddingTop: space.md, paddingBottom: space.xs },
  result: { minHeight: 56, paddingHorizontal: space.md, paddingVertical: space.sm, flexDirection: "row", alignItems: "center", gap: space.sm },
  resultSelected: { backgroundColor: colors.blueSoft },
  resultPressed: { backgroundColor: colors.subtle },
  glyph: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  resultCopy: { flex: 1, minWidth: 0 },
  resultTitle: { ...typography.bodyStrong, ...nameDirection, color: colors.ink },
  resultDetail: { ...typography.caption, color: colors.muted, marginTop: 2 },
  empty: { padding: space.xl, alignItems: "center", gap: space.xs },
  emptyTitle: { ...typography.heading, color: colors.ink },
}));
