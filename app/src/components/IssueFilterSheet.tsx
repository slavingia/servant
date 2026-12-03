import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { AppIcon } from "./AppIcon";
import { Button } from "./Button";
import { type FilterChoice, type FilterProperty } from "../lib/issue-board";
import { radius, space, typography, useTheme, createThemedStyles } from "../lib/theme";

export type Anchor = { x: number; y: number };
const POPOVER = 300;
const WIDE = 700;

// The Issues board's filter menus, like Notion's: under the button that opened them on a wide screen, a sheet from
// the bottom on a phone. "pick" lists properties to filter by; "values" lists one property's values to tick.
export function IssueFilterSheet({ menu, anchor, onClose }: {
  menu: null
    | { kind: "pick"; properties: { property: FilterProperty; title: string }[]; onPick: (p: FilterProperty) => void }
    | { kind: "values"; title: string; choices: FilterChoice[]; values: string[]; onToggle: (value: string) => void; onRemove: () => void };
  anchor: Anchor | null; onClose: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const [find, setFind] = useState("");
  const wide = width >= WIDE && anchor;
  const place = wide ? { position: "absolute" as const, top: Math.min(anchor.y, height - 200), left: Math.max(space.sm, Math.min(anchor.x, width - POPOVER - space.sm)) } : null;
  const close = () => { setFind(""); onClose(); };
  const words = find.trim().toLowerCase();
  const choices = menu?.kind === "values" ? menu.choices.filter(c => !words || c.title.toLowerCase().includes(words)) : [];
  return <Modal visible={!!menu} transparent animationType="fade" onRequestClose={close}>
    <Pressable accessibilityLabel="Close" style={[styles.scrim, wide && styles.clear]} onPress={close}>
      <Pressable style={[wide ? styles.popover : styles.sheet, place, wide && { maxHeight: height - place!.top - space.lg }]} accessibilityViewIsModal onPress={() => {}}>
        {menu?.kind === "pick" ? <>
          <Text accessibilityRole="header" style={styles.title}>Filter by</Text>
          {menu.properties.map(p => <Pressable key={p.property} accessibilityRole="button" onPress={() => menu.onPick(p.property)} style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
            <Text style={styles.label}>{p.title}</Text>
          </Pressable>)}
        </> : null}
        {menu?.kind === "values" ? <>
          <Text accessibilityRole="header" style={styles.title}>{menu.title}</Text>
          {menu.choices.length > 8 ? <TextInput accessibilityLabel={`Find a ${menu.title.toLowerCase()}`} placeholder={`Find a ${menu.title.toLowerCase()}`} placeholderTextColor={colors.muted}
            value={find} onChangeText={setFind} autoCapitalize="none" autoCorrect={false} style={styles.find} /> : null}
          <ScrollView style={styles.list}>
            {choices.map(c => {
              const on = menu.values.includes(c.value);
              return <Pressable key={c.value || "nobody"} accessibilityRole="checkbox" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={`${c.title}, ${c.count}`}
                onPress={() => menu.onToggle(c.value)} style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
                <View style={[styles.box, on && styles.boxOn]}>{on ? <AppIcon name="check" size={14} color={colors.onPrimary} strokeWidth={2.4} /> : null}</View>
                <Text style={[styles.label, styles.grow]}>{c.title}</Text>
                <Text style={styles.count}>{c.count}</Text>
              </Pressable>;
            })}
            {!choices.length ? <Text style={styles.none}>{words ? "Nothing matches" : "Nothing to pick yet"}</Text> : null}
          </ScrollView>
          <View style={styles.remove}>
            <Button label="Remove filter" kind="danger" compact onPress={() => { menu.onRemove(); close(); }} />
            <Button label="Done" kind="primary" compact onPress={close} />
          </View>
        </> : null}
      </Pressable>
    </Pressable>
  </Modal>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end", alignItems: "center", backgroundColor: colors.scrim },
  clear: { backgroundColor: "transparent" },
  sheet: { width: "100%", maxWidth: 480, maxHeight: "80%", backgroundColor: colors.background, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: space.lg, paddingBottom: space.xl },
  popover: { width: POPOVER, backgroundColor: colors.background, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingVertical: space.xs,
    elevation: 8, shadowColor: colors.ink, shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  title: { ...typography.label, color: colors.muted, paddingHorizontal: space.side, paddingVertical: space.xs },
  find: { ...controls.input, marginHorizontal: space.sm, marginBottom: space.xs },
  list: { flexGrow: 0 },
  option: { minHeight: 44, paddingHorizontal: space.side, flexDirection: "row", alignItems: "center", gap: space.sm },
  pressed: { backgroundColor: colors.surface },
  box: { width: 18, height: 18, borderRadius: radius.sm, borderWidth: 1.5, borderColor: colors.muted, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  label: { ...typography.body, color: colors.ink },
  grow: { flex: 1, minWidth: 0 },
  count: { ...typography.caption, color: colors.muted },
  none: { ...typography.caption, color: colors.muted, paddingHorizontal: space.side, paddingVertical: space.sm },
  remove: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: space.xxs, paddingTop: space.xs, paddingHorizontal: space.sm },
}));
