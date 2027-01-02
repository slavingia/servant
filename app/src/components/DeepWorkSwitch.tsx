import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSession } from "../lib/session";
import { ServerError } from "../lib/server";
import { DEEP_WORK_HINT } from "../lib/deep-work";
import { space, typography, useTheme, createThemedStyles } from "../lib/theme";
import { SwitchPicture } from "./Toggle";

// Your Deep work switch (deep-work.ts): under Preferences on your own page. Flipping it is instant; the server is told and your other devices follow.
// The whole row is the switch (role, label and state live on it); the track and thumb are its picture.
// State goes through aria-* props: native maps them to accessibilityState, and the web keeps only those.
export function DeepWorkSwitch() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { deepWork, setDeepWork } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flip = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await setDeepWork(!deepWork);
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Couldn't change that. Check your connection and try again.");
    } finally { setBusy(false); }
  };
  return (
    <View>
      <Pressable testID="deep-work-switch" accessibilityRole="switch" accessibilityLabel="Deep work" accessibilityHint={DEEP_WORK_HINT}
        aria-checked={deepWork} aria-busy={busy} aria-disabled={busy} disabled={busy} onPress={() => void flip()}
        style={state => [styles.row, state.pressed && { backgroundColor: colors.subtle }]}>
        <View style={styles.copy}>
          <Text style={[styles.label, deepWork && styles.on]}>Deep work</Text>
        </View>
        <SwitchPicture on={deepWork} />
      </Pressable>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  row: { minHeight: 56, paddingHorizontal: space.md, paddingVertical: space.sm, flexDirection: "row", alignItems: "center", gap: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  copy: { flex: 1, minWidth: 0 },
  label: { ...typography.body, color: colors.ink },
  on: { fontWeight: "600" },
  error: { ...typography.caption, color: colors.red, marginHorizontal: space.md, marginBottom: space.xs },
}));
