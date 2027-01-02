import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Chat } from "../lib/server";
import { chatLine, chatMark, chatTitle, markWords } from "../lib/sidebar-chats";
import { createThemedStyles, space, typography } from "../lib/theme";
import { shortTime } from "../lib/time-label";
import { ChatMarks, chatPeople } from "./ChatMark";

// One chat in a list with room for two lines: on a project's page and on the phone's first screen. `waiting` is a chat
// started while the server couldn't be reached.
export function ChatRow({ chat, waiting = false, onPress }: { chat: Chat; waiting?: boolean; onPress: () => void }) {
  const styles = useStyles();
  const mark = chatMark(chat), title = chatTitle(chat), people = chatPeople(chat), line = waiting ? "Waiting to send" : chatLine(chat), unread = mark === "unread";
  return <Pressable testID={`chat-row-${chat.id}`} accessibilityRole="button" onPress={onPress}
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
