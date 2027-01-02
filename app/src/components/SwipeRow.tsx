import React, { useCallback } from "react";
import * as Haptics from "expo-haptics";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SwipeSurface } from "./SwipeSurface";
import { space, typography, useTheme, createThemedStyles, pressedDim } from "../lib/theme";
import { AppIcon } from "./AppIcon";
import { allLabel } from "../lib/archive-all";

// Archive and Delete, side by side behind the row.
const BUTTONS_WIDTH = 184;

type RowBindings = {
  onPress: (go: () => void) => void;
  onLongPress: () => void;
  accessibilityActions: { name: string; label: string }[];
  onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => void;
  trailing: React.ReactNode;
};

// Swipe left to reveal Archive (or Restore) and Delete. Long press and the
// VoiceOver actions open the same choices; on web a "⋯" button does.
// Holding Archive (or Restore), when the list has others to move, does it to every row in the list.
export function SwipeRow({ name, archived, open, busy, onOpen, onClose, onArchive, onArchiveAll, onDelete, children }: {
  name: string;
  onArchiveAll?: () => void;
  archived: boolean;
  open: boolean;
  busy: boolean;
  onOpen: () => void;
  onClose: () => void;
  onArchive: () => void;
  onDelete: () => void;
  children: (bind: RowBindings) => React.ReactNode;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const archiveLabel = archived ? "Restore" : "Archive";
  const everyLabel = allLabel(archived);
  const archiveAll = onArchiveAll ? () => {
    if (busy) return;
    if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onArchiveAll();
  } : undefined;
  const settled = useCallback((reveal: boolean) => { if (reveal) onOpen(); else onClose(); }, [onClose, onOpen]);
  const bind: RowBindings = {
    onPress: (go) => { if (!busy) { if (open) onClose(); else go(); } },
    onLongPress: () => { if (!busy) onOpen(); },
    accessibilityActions: [{ name: "archive", label: archiveLabel }, ...(onArchiveAll ? [{ name: "archive-all", label: everyLabel }] : []), { name: "delete", label: "Delete chat" }],
    onAccessibilityAction: (e) => { if (!busy) { if (e.nativeEvent.actionName === "archive") onArchive(); if (e.nativeEvent.actionName === "archive-all") onArchiveAll?.(); if (e.nativeEvent.actionName === "delete") onDelete(); } },
    trailing: Platform.OS === "web" ? <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel={`Actions for ${name}`} accessibilityState={{ expanded: open, disabled: busy }} aria-expanded={open} onPress={open ? onClose : onOpen} style={({ pressed }) => [styles.more, pressed && pressedDim]}><AppIcon name="more" size={18} color={colors.muted} /></Pressable> : undefined,
  };
  return (
    <View style={styles.root}>
      {/* Only the row being acted on dims. Dimming every row let the action
          buttons behind each one show through the whole list. */}
      <SwipeSurface open={open} width={BUTTONS_WIDTH} enabled={!busy} onSettle={settled}
        rowStyle={{ zIndex: 1, backgroundColor: colors.background, opacity: busy && open ? 0.5 : 1 }}
        behindStyle={styles.actions}
        behindProps={{ ...(Platform.OS === "web" ? { "aria-hidden": !open } : { accessibilityElementsHidden: !open, importantForAccessibility: open ? "auto" as const : "no-hide-descendants" as const }), pointerEvents: open && !busy ? "auto" : "none" }}
        behind={<>
          <Pressable disabled={!open || busy} accessibilityRole="button" accessibilityLabel={`${archiveLabel} ${name}`} accessibilityHint={archiveAll ? `Hold to ${everyLabel.toLowerCase()}` : undefined} onPress={onArchive} onLongPress={onArchiveAll ? archiveAll : undefined} delayLongPress={450} style={({ pressed }) => [styles.action, styles.archive, pressed && pressedDim]}>
            <Text style={styles.label}>{archiveLabel}</Text>
          </Pressable>
          <Pressable disabled={!open || busy} accessibilityRole="button" accessibilityLabel={`Delete ${name}`} onPress={onDelete} style={({ pressed }) => [styles.action, styles.delete, pressed && pressedDim]}>
            <Text style={styles.label}>Delete</Text>
          </Pressable>
        </>}>
        {children(bind)}
      </SwipeSurface>
    </View>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { overflow: "hidden" },
  actions: { zIndex: 0, position: "absolute", right: 0, top: 0, bottom: 0, flexDirection: "row" },
  action: { flex: 1, minHeight: 44, paddingHorizontal: space.xs, alignItems: "center", justifyContent: "center" },
  archive: { backgroundColor: colors.primary },
  delete: { backgroundColor: colors.danger },
  label: { ...typography.label, color: colors.onPrimary },
  more: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center", marginRight: space.xs },
}));
