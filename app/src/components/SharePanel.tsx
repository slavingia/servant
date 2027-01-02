import { useEffect, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Avatar } from "./Messaging";
import { Button, IconButton } from "./Button";
import { Radio } from "./Radio";
import { Toggle } from "./Toggle";
import { audienceOf, type ChatAudience } from "../lib/chat-members";
import { chatMade } from "../lib/new-chat";
import { useWideLayout } from "../lib/layout";
import { api, ServerError, type Account, type Chat, type Person, type Project } from "../lib/server";
import { createThemedStyles, nameDirection, radius, space, typography, useTheme } from "../lib/theme";

const FOUND = 6;

// Who is in an agent chat, and who can open it: one panel for both, behind the faces in the chat's header. Its starter
// changes it; everyone else there sees it.
export function SharePanel({ account, chat, people, project, onChange, onClose }: {
  account: Account; chat: Chat; people: readonly Person[]; /** The chat's project, when it has one. */ project?: Project;
  onChange: (chat: Chat) => void; onClose: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const wide = useWideLayout();
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer); }, [copied]);
  // Its starter decides who can open it, or a server owner once the starter is gone.
  const own = !chat.readOnly, mine = own || chat.manages === true, me = account.user.id, members = chat.members ?? [];
  const starter = chat.author ?? { id: me, name: account.user.name };
  const audience = audienceOf(chat);
  const change = async (run: () => Promise<Chat>, failed: string) => {
    setBusy(true); setError(null);
    try { await chatMade(account, chat.id); onChange(await run()); return true; }
    catch (e) { setError(e instanceof ServerError ? e.message : failed); return false; }
    finally { setBusy(false); }
  };
  const query = search.trim().toLowerCase();
  const inIt = new Set([starter.id, ...members.map(m => m.id)]);
  const found = query ? people.filter(p => !p.agent && !inIt.has(p.id) && p.name.toLowerCase().includes(query)).slice(0, FOUND) : [];
  const add = async (id: string) => { if (await change(() => api.addChatMembers(account, chat.id, [id]), "Couldn't add them. Try again.")) setSearch(""); };
  const openTo = (to: ChatAudience) => void change(() => api.openChatTo(account, chat.id, { shared: to === "team", ...(chat.projectId ? { projectShared: to === "project" } : {}) }), "Couldn't change who can open it. Try again.");
  const choices: [ChatAudience, string][] = [["people", "Only people here"], ...(project ? [["project", `Everyone in ${project.name}`] as [ChatAudience, string]] : []), ["team", `Everyone on ${account.serverName}`]];
  // A page in a browser has an address to hand on; the phone app and the Mac app have none.
  const link = Platform.OS === "web" && /^https?:$/.test(window.location.protocol) ? `${window.location.origin}/chat/${chat.id}` : null;
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <View style={[styles.scrim, wide && styles.scrimWide]}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} />
      <View testID="share-panel" accessibilityViewIsModal style={[styles.panel, wide ? styles.panelWide : styles.panelPhone]}>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>People in this chat</Text>
          <IconButton icon="close" label="Close" edge="end" onPress={onClose} />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          {mine ? <>
            <TextInput testID="share-search" accessibilityLabel="Add a person" placeholder="Add a person" placeholderTextColor={colors.muted} value={search} onChangeText={setSearch} autoCorrect={false} style={styles.search} />
            {found.map(p => <Pressable key={p.id} testID={`share-add-${p.id}`} accessibilityRole="button" accessibilityLabel={`Add ${p.name}`} disabled={busy} onPress={() => void add(p.id)} style={({ pressed }) => [styles.person, pressed && styles.pressed]}>
              <Avatar name={p.name} userId={p.id} size={28} />
              <Text style={styles.name}>{p.name}</Text>
              <Text style={styles.detail}>Add</Text>
            </Pressable>)}
            {query && !found.length ? <Text style={styles.detail}>{people.some(p => inIt.has(p.id) && p.name.toLowerCase().includes(query)) ? "They're already in this chat" : `No one on ${account.serverName} has that name`}</Text> : null}
          </> : null}
          <View style={styles.person}>
            <Avatar name={starter.name} userId={starter.id} size={28} />
            <Text style={styles.name}>{starter.name}</Text>
            <Text style={styles.detail}>{own ? "You, started this chat" : "Started this chat"}</Text>
          </View>
          {members.map(m => <View key={m.id} style={styles.person}>
            <Avatar name={m.name} userId={m.id} size={28} />
            <Text style={styles.name}>{m.name}</Text>
            {m.id === me ? <Text style={styles.detail}>You</Text> : null}
            {/* An earlier version could add someone to only part of a chat. They read from there, and can't write. */}
            {m.since > 0 && mine ? <Button kind="link" compact label="Show all of it" accessibilityLabel={`Let ${m.name} see the whole chat and write in it`} disabled={busy} onPress={() => void add(m.id)} /> : null}
            {mine ? <IconButton icon="close" size={16} edge="end" label={`Remove ${m.name} from this chat`} disabled={busy} onPress={() => void change(() => api.removeChatMember(account, chat.id, m.id), "Couldn't remove them. Try again.")} /> : null}
          </View>)}
          <View style={styles.rule} />
          <Text style={styles.label}>Who can open it</Text>
          {mine ? <View accessibilityRole="radiogroup" accessibilityLabel="Who can open it">
            {choices.map(([id, label]) => <Radio key={id} testID={`share-${id}`} accessibilityState={{ checked: audience === id, disabled: busy }} aria-checked={audience === id} disabled={busy} onPress={() => { if (audience !== id) openTo(id); }} style={({ pressed }) => [styles.choice, pressed && styles.pressed]}>
              <View style={[styles.dot, audience === id && styles.dotOn]}>{audience === id ? <View style={styles.dotInner} /> : null}</View>
              <Text style={styles.name}>{label}</Text>
            </Radio>)}
          </View> : <Text style={styles.name}>{choices.find(([id]) => id === audience)?.[1] ?? "Everyone in its project"}</Text>}
          {/* Shared before people could write in each other's chats: it stays as it was until its starter says so. */}
          {mine && chat.together === false ? <View style={styles.choice}>
            <Text style={styles.name}>Let people write</Text>
            <Toggle testID="share-together" label="Let people write in this chat" value={false} disabled={busy} onValueChange={() => void change(() => api.openChatTo(account, chat.id, { together: true }), "Couldn't change that. Try again.")} />
          </View> : null}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Text style={styles.note}>{chat.together === false ? "People it is shared with can read it. " : "Everyone who can open it can write in it, and see what the agent finds or makes here. "}Server owners can open every chat.</Text>
          {link ? <Button testID="share-copy" kind="secondary" compact icon="copy" label={copied ? "Copied" : "Copy link"} widest="Copy link" style={styles.copy} onPress={() => { void Clipboard.setStringAsync(link).then(() => setCopied(true), () => setError("Couldn't copy the link")); }} /> : null}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.scrim },
  // Beside the button that opened it, over a chat that stays readable.
  scrimWide: { justifyContent: "flex-start", alignItems: "flex-end", backgroundColor: "transparent", paddingTop: space.xxl + space.xs, paddingHorizontal: space.xs },
  panel: { backgroundColor: colors.background, paddingTop: space.xs },
  panelWide: { width: 360, maxHeight: "85%", borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, boxShadow: `0 8px 32px ${colors.scrim}` },
  panelPhone: { maxHeight: "90%", borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingBottom: space.lg },
  head: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.md },
  title: { ...typography.heading, color: colors.ink, flex: 1, minWidth: 0 },
  body: { paddingHorizontal: space.md, paddingBottom: space.md },
  search: { ...controls.input, marginBottom: space.xs },
  person: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.sm },
  pressed: { backgroundColor: colors.surface },
  name: { ...typography.body, ...nameDirection, color: colors.ink, flex: 1, minWidth: 0 },
  detail: { ...typography.caption, color: colors.muted },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: space.sm },
  label: { ...typography.captionStrong, color: colors.ink },
  choice: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.sm },
  dot: { width: 20, height: 20, borderRadius: radius.pill, borderWidth: 2, borderColor: colors.borderStrong, alignItems: "center", justifyContent: "center" },
  dotOn: { borderColor: colors.primary },
  dotInner: { width: 10, height: 10, borderRadius: radius.pill, backgroundColor: colors.primary },
  error: { ...typography.caption, color: colors.red, paddingVertical: space.xs },
  note: { ...typography.caption, color: colors.muted, paddingVertical: space.xs },
  copy: { alignSelf: "flex-start", marginTop: space.xs },
}));
