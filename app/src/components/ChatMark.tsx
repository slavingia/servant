import { StyleSheet, View } from "react-native";
import type { Chat } from "../lib/server";
import { chatMark } from "../lib/sidebar-chats";
import { createThemedStyles, radius, space, useTheme } from "../lib/theme";
import { AppIcon } from "./AppIcon";
import { Avatar } from "./Messaging";
import { Pulse } from "./Skeleton";

// What a chat's row shows at its end, in the sidebar and on a project's page: the one thing to know about it, then the
// faces of who else is in it. The row's own label says both in words.
export function ChatMarks({ chat }: { chat: Chat }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const mark = chatMark(chat);
  return <>
    {mark === "running" ? <Pulse style={styles.running}>{[0, 1, 2].map(i => <View key={i} style={styles.runningDot} />)}</Pulse>
      : mark === "failed" ? <AppIcon name="warning" size={16} color={colors.red} />
      : mark === "unread" ? <View style={styles.unreadDot} /> : null}
    {chatPeople(chat).slice(0, 2).map(p => <Avatar key={p.id} name={p.name} userId={p.id} size={18} />)}
  </>;
}

/** Who else is in it: the author of someone else's chat, the people added to your own. */
export const chatPeople = (chat: Chat) => chat.readOnly ? (chat.author ? [chat.author] : []) : chat.members ?? [];

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  running: { flexDirection: "row", gap: space.xxs },
  runningDot: { width: 5, height: 5, borderRadius: radius.pill, backgroundColor: colors.blue },
  unreadDot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.primary },
}));
