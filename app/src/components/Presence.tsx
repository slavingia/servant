import { useEffect, useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { useLivePresence } from "../lib/live";
import { presenceLabel, type PresenceDotState } from "../lib/message-status";
import type { Person } from "../lib/server";
import { typography, useTheme, createThemedStyles } from "../lib/theme";

export function useStatusNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** The people whose presence has something to say; a bar above a DM hides when nobody's does. */
export function usePresentPeers(people: readonly Person[]) {
  const { presence, connected } = useLivePresence();
  const now = useStatusNow();
  return people.filter(person => !person.agent && presenceLabel(presence[person.id] ?? { ...person, online: false }, now, connected));
}

/**
 * The badge on an avatar's corner (message-status.ts presenceDot): a green dot for someone available, and nothing for
 * anyone else unless `offColor` asks for a grey dot. `ring` is the colour behind the avatar.
 */
export function PresenceDot({ status, size = 8, ring, offColor, style }: {
  status: PresenceDotState; size?: number; ring: string; offColor?: string; style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  if (status === "off" && !offColor) return null;
  return <View testID={status === "online" ? "presence-online" : "presence-off"}
    style={[{ position: "absolute", right: -2, bottom: -2, width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: ring, backgroundColor: status === "online" ? colors.green : offColor }, style]} />;
}

export function PresenceLine({ person, style }: { person: Person; style?: StyleProp<TextStyle> }) {
  const styles = useStyles();
  const { presence, connected } = useLivePresence();
  const now = useStatusNow();
  if (person.agent) return null;
  const label = presenceLabel(presence[person.id] ?? { ...person, online: false }, now, connected);
  if (!label) return null;
  return <Text accessibilityLabel={`${person.name}, ${label}`} style={[styles.status, style]}>{label === "Online" ? <Text style={styles.online}>● </Text> : null}{label}</Text>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  status: { ...typography.meta, color: colors.muted },
  online: { color: colors.green },
}));
