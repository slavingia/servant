import { Text, View, StyleSheet } from "react-native";
import { AppIcon } from "./AppIcon";
import type { EmailLine } from "../lib/person-email";
import { space, typography, createThemedStyles, useTheme } from "../lib/theme";

// A person's work email under their role (lib/person-email.ts), for owners: the same line on People and on their page.
export function EmailNote({ line }: { line: EmailLine }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <View style={styles.emailRow}>
    {line.unverified ? <View style={styles.emailMark}><AppIcon name="warning" size={13} color={colors.red} /></View> : null}
    <Text style={styles.emailText}>{line.text}</Text>
  </View>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  emailRow: { flexDirection: "row", alignItems: "center", gap: space.xxs, marginTop: space.xxs },
  // The mark keeps its size when a long address has to give way.
  emailMark: { flexShrink: 0 },
  emailText: { ...typography.caption, color: colors.muted, flexShrink: 1, minWidth: 0 },
}));
