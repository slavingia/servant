import { Radio } from "./Radio";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { AppIcon } from "./AppIcon";
import { liveChoice, liveProject } from "../lib/new-chat-choice";
import type { Project } from "../lib/server";
import { radius, space, typography, useTheme, createThemedStyles } from "../lib/theme";

// "New chat" choices (there is no "just the agent": a project covers it, new-chat-choice.ts): see a project's app as
// it runs (for the projects passed as `live`, docs/live-prototyping.md), or work in a project.
export function ProjectSheet({ visible, projects, live = [], selected = null, title = "New chat", onPick, onClose }: { visible: boolean; projects: Project[]; /** Projects whose app this person can prototype as it runs. */ live?: Project[]; selected?: string | null; title?: string; onPick: (project: string | null) => void; onClose: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const options: { id: string; name: string; description?: string }[] = [
    // One row per project that says how to run its app: the app runs beside the chat.
    ...live.map(p => ({ id: liveChoice(p.id), name: "Prototype the app", description: `${p.name}. It runs beside the chat and changes as the agent works` })),
    ...projects.map(p => ({ id: p.id, name: p.name, description: p.description || p.repo || undefined })),
  ];
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <Pressable accessibilityLabel="Close" style={styles.scrim} onPress={onClose}>
      <Pressable style={styles.sheet} accessibilityViewIsModal onPress={() => {}}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {options.map(option => <Radio key={option.id} testID={`project-${option.id}`} accessibilityState={{ checked: option.id === selected }} aria-checked={option.id === selected}
          accessibilityLabel={option.description ? `${option.name}. ${option.description}` : option.name}
          onPress={() => onPick(option.id)} style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
          <View style={styles.icon}><AppIcon name={liveProject(option.id) ? "play" : "project"} size={17} color={colors.blueDark} /></View>
          <View style={styles.copy}>
            <Text style={styles.label}>{option.name}</Text>
            {option.description ? <Text style={styles.description}>{option.description}</Text> : null}
          </View>
          {option.id === selected ? <AppIcon name="check" size={18} color={colors.blue} /> : null}
        </Radio>)}
      </Pressable>
    </Pressable>
  </Modal>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end", alignItems: "center", backgroundColor: colors.scrim },
  sheet: { width: "100%", maxWidth: 480, backgroundColor: colors.background, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: space.lg, paddingBottom: space.xxl },
  title: { ...typography.heading, color: colors.ink, paddingHorizontal: space.side, marginBottom: space.xs },
  option: { minHeight: 56, paddingHorizontal: space.side, paddingVertical: space.xs, flexDirection: "row", alignItems: "center", gap: space.sm },
  icon: { width: 34, height: 34, borderRadius: radius.md, backgroundColor: colors.blueSoft, alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, minWidth: 0 },
  label: { ...typography.body, color: colors.ink },
  description: { ...typography.caption, color: colors.muted, marginTop: 2 },
  pressed: { backgroundColor: colors.surface },
}));
