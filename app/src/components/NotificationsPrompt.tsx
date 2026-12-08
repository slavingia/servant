import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useNotifications } from "../lib/notifications";
import { space, typography, useTheme } from "../lib/theme";
import { Button } from "./Button";

// Web only (it is placed in the wide layout of a browser): browsers alert only after the person allows it, and
// may ask only after a click, so notifications can't simply be on. This bar offers it once, above every page,
// until they turn it on or choose Not now. It stays away where the browser can't do it, where it is already
// on, and where the site is blocked (the browser would refuse without asking).
const DISMISSED = "servant.notifications.prompt";
const dismissed = () => { try { return globalThis.localStorage?.getItem(DISMISSED) === "no"; } catch { return false; } };

export function NotificationsPrompt() {
  const { supported, enabled, busy, error, enable, disable } = useNotifications();
  const { colors } = useTheme();
  const [hidden, setHidden] = useState(dismissed);
  const blocked = typeof Notification !== "undefined" && Notification.permission === "denied";
  // `disable` exists only for a browser: the Mac app has its own alerts and never shows this.
  if (!supported || !disable || enabled || hidden || blocked) return null;
  const notNow = () => { try { globalThis.localStorage?.setItem(DISMISSED, "no"); } catch { /* private window */ } setHidden(true); };
  return (
    <View accessibilityRole="summary" style={[styles.root, { backgroundColor: colors.blueSoft, borderBottomColor: colors.line }]}>
      <Text style={[styles.text, { color: colors.ink }]}>{error ?? "Get notified about new messages and agent replies in this browser"}</Text>
      <View style={styles.actions}>
        <Button compact label="Turn on" busy={busy} onPress={enable} testID="notifications-prompt-on" />
        <Button compact kind="link" label="Not now" disabled={busy} onPress={notNow} testID="notifications-prompt-dismiss" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm, paddingHorizontal: space.side, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  text: { ...typography.body, flexShrink: 1, flexGrow: 1, minWidth: 0 },
  actions: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
