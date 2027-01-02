import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppIcon, type AppIconName } from "./AppIcon";
import { ConversationKeyboardView } from "./ConversationKeyboardView";
import { Composer } from "./Messaging";
import { ProjectSheet } from "./ProjectSheet";
import { choiceKey, choiceName, liveChoice, liveProjects, newChatOptions, remembered, resolveChoice } from "../lib/new-chat-choice";
import { useWideLayout } from "../lib/layout";
import { openNewChat } from "../lib/new-chat";
import { useProjects } from "../lib/projects-store";
import { useSession } from "../lib/session";
import { getItem, setItem } from "../lib/storage";
import { createThemedStyles, pressedDim, radius, space, typography, useTheme } from "../lib/theme";

// Where a wide window opens, and a phone's New chat: one question and a box to answer it in. Nothing is made until it is sent, so looking and
// leaving leaves nothing behind.
export function NewChat() {
  const styles = useStyles();
  const { account } = useSession();
  const userId = account?.user.id;
  const [choice, setChoice] = useState<string | null>(null);
  useEffect(() => { if (userId) void getItem(choiceKey(userId)).then(value => setChoice(value || null)).catch(() => {}); }, [userId]);
  const pick = (next: string | null) => {
    setChoice(next);
    if (userId) void setItem(choiceKey(userId), remembered(next)).catch(() => {});
  };
  const wide = useWideLayout(), insets = useSafeAreaInsets();
  // From People: who the chat is shared with as it is made (/new?with=<person>&name=<their name>).
  const params = useLocalSearchParams<{ with?: string; name?: string }>();
  const [alone, setAlone] = useState(false);
  const person = params.with && !alone ? { id: params.with, name: params.name || "them" } : undefined;
  const clear = () => setAlone(true);
  if (!account) return null;
  // On a phone the box is at the bottom, where the chat it opens has it. The chat takes this page's place, so Back
  // from it is the list.
  if (!wide) return <ConversationKeyboardView>
    <View style={[styles.phone, { paddingBottom: insets.bottom }]}>
      <View style={styles.phoneQuestion}><Text accessibilityRole="header" style={[styles.title, styles.phoneTitle]}>What do you want to work on?</Text></View>
      <StartChat placeholder="Ask anything" draftKey="new-chat" choice={choice} onPick={pick} person={person} onClearPerson={clear} autoFocus replace />
    </View>
  </ConversationKeyboardView>;
  return <View style={styles.root}>
    <View style={styles.column}>
      <Text accessibilityRole="header" style={styles.title}>What do you want to work on?</Text>
      <StartChat placeholder="Ask anything" draftKey="new-chat" choice={choice} onPick={pick} person={person} onClearPerson={clear} />
    </View>
  </View>;
}

/**
 * The box that starts a chat. With `onPick` the person says which project it is about; without it, it is about
 * `choice` (a project's own page).
 */
export function StartChat({ placeholder, draftKey, choice, onPick, person, onClearPerson, autoFocus = false, replace = false }: { placeholder: string; draftKey: string; choice: string | null; onPick?: (choice: string | null) => void; person?: { id: string; name: string }; onClearPerson?: () => void; autoFocus?: boolean; replace?: boolean }) {
  const { account } = useSession();
  const projects = useProjects();
  const wide = useWideLayout();
  const [choosing, setChoosing] = useState(false);
  const [prototype, setPrototype] = useState(false);
  if (!account) return null;
  const about = resolveChoice(projects, choice);
  const canPrototype = !!about && liveProjects(projects).some(p => p.id === about);
  return <>
    <Composer placeholder={placeholder} draftKey={draftKey} autoFocus={wide || autoFocus}
      onSend={async (text, files = []) => {
        openNewChat(account, { ...newChatOptions(prototype && canPrototype ? liveChoice(about) : about), ...(person ? { people: [person.id] } : {}) }, {}, "", { text, files }, replace);
        return true;
      }}
      chipsAbove={!wide}
      chips={<>
        {person ? <Chip icon="people" label={wide ? `With ${person.name}` : person.name} spoken={`Shared with ${person.name}. Press to keep it to yourself`} on onPress={() => onClearPerson?.()} /> : null}
        {onPick && about ? <Chip icon="project" label={choiceName(projects, about)} spoken={`About ${choiceName(projects, about)}. Change`} onPress={() => setChoosing(true)} /> : null}
        {canPrototype ? <Chip icon="eye" label={wide ? "Prototype the app" : "Prototype"} spoken="Prototype the app" on={prototype} onPress={() => setPrototype(on => !on)} /> : null}
      </>} />
    {choosing && projects ? <ProjectSheet visible projects={projects.list} selected={about} title="This chat is about"
      onPick={next => { onPick?.(next); setChoosing(false); }} onClose={() => setChoosing(false)} /> : null}
  </>;
}

// A 32-point pill inside a 44-point control. `on` makes it a switch that says whether it is on.
function Chip({ icon, label, spoken, on, onPress }: { icon: AppIconName; label: string; spoken?: string; on?: boolean; onPress: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={spoken ?? label} aria-pressed={on} onPress={onPress} style={({ pressed }) => [styles.chipTarget, pressed && pressedDim]}>
    <View style={[styles.chip, on && styles.chipOn]}>
      <AppIcon name={icon} size={16} color={on ? colors.blueDark : colors.ink} />
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </View>
  </Pressable>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, justifyContent: "center", alignItems: "center", paddingBottom: space.xxl * 2, backgroundColor: colors.background },
  phone: { flex: 1, backgroundColor: colors.background },
  phoneTitle: { ...typography.title },
  phoneQuestion: { flex: 1, justifyContent: "center" },
  column: { width: "100%", maxWidth: 768 },
  title: { ...typography.display, color: colors.ink, textAlign: "center", marginBottom: space.lg, paddingHorizontal: space.side },
  chipTarget: { minHeight: 44, justifyContent: "center" },
  chip: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line },
  chipOn: { backgroundColor: colors.blueSoft, borderColor: colors.blueSoft },
  chipText: { ...typography.captionStrong, color: colors.ink },
  chipTextOn: { color: colors.blueDark },
}));
