import { useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { AppIcon } from "./AppIcon";
import { pickProjectFile } from "./Attachments";
import { Button, ButtonGroup, IconButton } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { shareAttachment } from "./MediaGallery";
import { Avatar } from "./Messaging";
import { Radio } from "./Radio";
import { Toggle } from "./Toggle";
import { useWideLayout } from "../lib/layout";
import { formatFileSize } from "../lib/media";
import { ACCESS_LEVELS, accessWords, INSTRUCTIONS_MAX, instructionsChanged, peopleToAdd } from "../lib/project-details";
import { forgetProject } from "../lib/projects-store";
import { api, ServerError, type Account, type Person, type Project, type ProjectPerson } from "../lib/server";
import { createThemedStyles, nameDirection, radius, space, typography, useTheme } from "../lib/theme";

type Props = { account: Account; project: Project; onChange: (project: Project) => void };
type Asking = { title: string; description: string; label: string; run: () => Promise<void> };

// What everyone's chats in a project share: the instructions the agent follows, the files it can read, and who is in
// it. Beside the chats in a wide window, and a panel over them everywhere else (ProjectDetailsPanel).
export function ProjectDetails({ account, project, onChange }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { canEdit, canWrite } = project;
  const me = account.user.id;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [everyone, setEveryone] = useState<Person[] | null>(null);
  const [search, setSearch] = useState("");
  const run = async (what: string, work: () => Promise<void>, failed: string) => {
    if (busy) return false;
    setBusy(what); setError(null);
    try { await work(); return true; }
    catch (e) { setError(e instanceof ServerError || e instanceof Error ? e.message : failed); return false; }
    finally { setBusy(null); }
  };
  const openAdd = () => { setSearch(""); setEveryone([]); api.people(account).then(d => setEveryone(d.people), () => { setEveryone(null); setError("Couldn't load the people on this server. Try again."); }); };
  const addFile = () => void run("file", async () => { const file = await pickProjectFile(); if (file) onChange(await api.addProjectFile(account, project.id, file.name, file.data)); }, "Couldn't add the file");
  const openFile = (file: Project["files"][number]) => void run(file.id, async () => shareAttachment({ ...file, mime: "application/octet-stream" }, await api.projectFile(account, project.id, file.id)), "Couldn't open the file");
  const confirm = async () => { if (asking && await run("ask", asking.run, "That didn't work. Try again.")) setAsking(null); };
  const gone = () => { forgetProject(project.id, account); router.replace("/agent"); };
  const found = everyone ? peopleToAdd(everyone, project, search) : [];
  const person = project.people.find(p => p.key === editing);
  const shown = !writing && !renaming && !person && !asking;
  return <View>
    {error && shown ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

    <View style={styles.head}>
      <Text accessibilityRole="header" style={styles.section}>Instructions</Text>
      {canWrite ? <Button testID="project-instructions" kind="link" compact label={project.notes.trim() ? "Edit" : "Add"} accessibilityLabel={project.notes.trim() ? "Edit instructions" : "Add instructions"} style={styles.act} onPress={() => { setError(null); setWriting(true); }} /> : null}
    </View>
    {project.notes.trim()
      ? <Pressable accessibilityRole="button" accessibilityLabel="Read the instructions" onPress={() => { setError(null); setWriting(true); }} style={({ pressed }) => [styles.words, pressed && styles.pressed]}><Text numberOfLines={6} style={styles.body}>{project.notes.trim()}</Text></Pressable>
      : <Text style={styles.nothing}>What the agent should know and do in every chat here.</Text>}

    <View style={[styles.head, styles.next]}>
      <Text accessibilityRole="header" style={styles.section}>Files</Text>
      {canWrite ? <Button testID="project-add-file" kind="link" compact label="Add" accessibilityLabel="Add a file" busy={busy === "file"} disabled={!!busy} style={styles.act} onPress={addFile} /> : null}
    </View>
    {project.files.map(file => <View key={file.id} style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.name}`} disabled={!!busy} onPress={() => openFile(file)} style={({ pressed }) => [styles.file, pressed && styles.pressed]}>
        <AppIcon name="paperclip" size={16} color={colors.muted} />
        <Text style={styles.name}>{file.name}</Text>
        <Text style={styles.detail}>{busy === file.id ? "Opening…" : formatFileSize(file.size)}</Text>
      </Pressable>
      {canWrite ? <IconButton icon="close" size={16} edge="end" label={`Remove ${file.name}`} disabled={!!busy} onPress={() => setAsking({ title: `Remove ${file.name}?`, description: "The agent won't have it in this project's chats any more.", label: "Remove", run: async () => onChange(await api.removeProjectFile(account, project.id, file.id)) })} /> : null}
    </View>)}
    {!project.files.length ? <Text style={styles.nothing}>Files the agent can read in every chat here.</Text> : null}

    <View style={[styles.head, styles.next]}>
      <Text accessibilityRole="header" style={styles.section}>People</Text>
      {!canEdit ? null : everyone ? <Button testID="project-add-person" kind="link" compact label="Done" accessibilityLabel="Done adding people" style={styles.act} onPress={() => setEveryone(null)} />
        : <Button testID="project-add-person" kind="link" compact label="Add" accessibilityLabel="Add a person" style={styles.act} onPress={openAdd} />}
    </View>
    {everyone ? <>
      <TextInput testID="project-person-search" autoFocus accessibilityLabel="Add a person" placeholder="Add a person" placeholderTextColor={colors.muted} value={search} onChangeText={setSearch} autoCorrect={false} style={styles.search} />
      {found.map(p => <Pressable key={p.id} testID={`project-add-${p.id}`} accessibilityRole="button" accessibilityLabel={`Add ${p.name}`} disabled={!!busy} style={({ pressed }) => [styles.file, pressed && styles.pressed]}
        onPress={() => void run(p.id, async () => { onChange(await api.setProjectPerson(account, project.id, { userId: p.id }, "write")); setSearch(""); }, "Couldn't add them. Try again.")}>
        <Avatar name={p.name} userId={p.id} size={28} />
        <Text style={styles.name}>{p.name}</Text>
        <Text style={styles.detail}>Add</Text>
      </Pressable>)}
      {search.trim() && !found.length ? <Text style={styles.nothing}>No one else on {account.serverName} has that name.</Text> : null}
    </> : null}
    {project.people.map(p => {
      const row = <>
        <Avatar name={p.name} userId={p.id} size={28} />
        <Text style={styles.name}>{p.id ? p.name : `GitHub: ${p.github ?? p.name}`}{p.id === me ? " (you)" : ""}</Text>
        <Text style={styles.detail}>{accessWords(p)}</Text>
      </>;
      return canEdit ? <Pressable key={p.key} testID={`project-person-${p.id ?? p.key}`} accessibilityRole="button" accessibilityLabel={`${p.name}. ${accessWords(p)}. Change`} onPress={() => { setError(null); setEditing(p.key); }} style={({ pressed }) => [styles.file, pressed && styles.pressed]}>{row}</Pressable>
        : <View key={p.key} style={styles.row}><View style={styles.file}>{row}</View>
          {p.id === me ? <IconButton icon="close" size={16} edge="end" label={`Leave ${project.name}`} testID="project-leave" disabled={!!busy} onPress={() => setAsking({ title: `Leave ${project.name}?`, description: "You won't see its chats, instructions or files. Your own chats stay with you.", label: "Leave project", run: async () => { await api.removeProjectPerson(account, project.id, "me"); gone(); } })} /> : null}
        </View>;
    })}
    {canEdit ? <View style={styles.file}>
      <Text style={styles.name}>Everyone on {account.serverName}</Text>
      {project.everyone && project.everyone !== "read" ? <Text style={styles.detail}>{ACCESS_LEVELS[project.everyone].label}</Text> : null}
      <Toggle testID="project-everyone" label={`Everyone on ${account.serverName} can open this project`} value={!!project.everyone} disabled={!!busy} onValueChange={on => void run("everyone", async () => onChange(await api.updateProject(account, project.id, { everyone: on ? "read" : null })), "Couldn't change that. Try again.")} />
    </View> : project.everyone ? <Text style={styles.nothing}>Everyone on {account.serverName} can open it.</Text> : null}

    {canEdit ? <Button testID="project-rename" kind="link" compact label="Rename or delete" style={styles.foot} onPress={() => { setError(null); setRenaming(true); }} /> : null}

    {writing ? <WriteDialog title="Instructions" help="The agent follows these in every chat in this project. Everyone in the project can read them." value={project.notes} readOnly={!canWrite} max={INSTRUCTIONS_MAX} multiline
      onSave={async notes => onChange(await api.updateProject(account, project.id, { notes }))} onClose={() => setWriting(false)} /> : null}
    {renaming ? <WriteDialog title="Project name" value={project.name} max={60} onSave={async name => onChange(await api.updateProject(account, project.id, { name }))} onClose={() => setRenaming(false)}
      extra={<Button testID="project-delete" kind="danger" label="Delete project" onPress={() => { setRenaming(false); setAsking({ title: `Delete ${project.name}?`, description: "Its instructions and files go. Everyone keeps their chats; they leave the project.", label: "Delete project", run: async () => { await api.deleteProject(account, project.id); gone(); } }); }} />} /> : null}
    {person ? <PersonDialog account={account} project={project} person={person} onChange={onChange} onClose={() => setEditing(null)} /> : null}
    {asking ? <ConfirmDialog visible title={asking.title} description={asking.description} confirmLabel={asking.label} busy={busy === "ask"} error={error} onConfirm={() => void confirm()} onCancel={() => { setAsking(null); setError(null); }} /> : null}
  </View>;
}

/** The same, over the page: a phone, or a window with no room beside the chats. */
export function ProjectDetailsPanel({ onClose, ...props }: Props & { onClose: () => void }) {
  const styles = useStyles();
  const wide = useWideLayout();
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <View style={[styles.scrim, wide && styles.scrimWide]}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} />
      <View testID="project-panel" accessibilityViewIsModal style={[styles.panel, wide ? styles.panelWide : styles.panelPhone]}>
        <View style={styles.panelHead}>
          <Text accessibilityRole="header" style={styles.title}>{props.project.name}</Text>
          <IconButton icon="close" label="Close" edge="end" onPress={onClose} />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.panelBody}><ProjectDetails {...props} /></ScrollView>
      </View>
    </View>
  </Modal>;
}

function WriteDialog({ title, help, value, max, multiline, readOnly, extra, onSave, onClose }: { title: string; help?: string; value: string; max: number; multiline?: boolean; readOnly?: boolean; /** Another action, at the other end of the buttons. */ extra?: ReactNode; onSave: (text: string) => Promise<void>; onClose: () => void }) {
  const styles = useStyles();
  const [text, setText] = useState(value);
  // What was there when this was opened. A teammate may save theirs while this person is still writing.
  const [from, setFrom] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const over = text.length - max;
  const save = async () => {
    if (busy || readOnly || over > 0 || (!multiline && !text.trim())) return;
    if (text === value) return onClose();
    if (instructionsChanged(from, value)) { setFrom(value); setError("Someone changed this while you were writing. Save again to replace theirs, or cancel to keep it."); return; }
    setBusy(true); setError(null);
    try { await onSave(multiline ? text.trim() : text.trim().replace(/\s+/g, " ")); onClose(); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't save that. Try again."); setBusy(false); }
  };
  return <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.dialogScrim}>
      <View accessibilityViewIsModal style={[styles.dialog, multiline && styles.dialogBig]}>
        <Text accessibilityRole="header" style={styles.dialogTitle}>{title}</Text>
        {help ? <Text style={styles.help}>{help}</Text> : null}
        {readOnly ? <ScrollView style={styles.reading}><Text selectable style={styles.body}>{value.trim()}</Text></ScrollView>
          : <TextInput testID="project-text" autoFocus accessibilityLabel={title} value={text} onChangeText={setText} multiline={multiline} onSubmitEditing={multiline ? undefined : () => void save()} style={[styles.input, multiline && styles.inputBig]} />}
        {over > 0 ? <Text accessibilityRole="alert" style={styles.error}>{`${over.toLocaleString()} characters too long`}</Text> : error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <ButtonGroup align={extra ? "between" : "end"} style={styles.dialogFoot}>
          {extra}
          <ButtonGroup>
            <Button kind="secondary" label={readOnly ? "Close" : "Cancel"} disabled={busy} onPress={onClose} />
            {readOnly ? null : <Button testID="project-save" label="Save" busy={busy} disabled={over > 0 || (!multiline && !text.trim())} onPress={() => void save()} />}
          </ButtonGroup>
        </ButtonGroup>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

// What one person may do here, for the project's owners.
function PersonDialog({ account, project, person, onChange, onClose }: Props & { person: ProjectPerson; onClose: () => void }) {
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (work: () => Promise<Project | undefined>, done?: () => void) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { const next = await work(); if (next) onChange(next); done?.(); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't change that. Try again."); }
    setBusy(false);
  };
  // Taking yourself out may take the project away with it, so it is not done here.
  const self = person.id === account.user.id;
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.dialogScrim}>
      <View accessibilityViewIsModal style={styles.dialog}>
        <Text accessibilityRole="header" style={styles.dialogTitle}>{person.name}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={`What ${person.name} can do`}>
          {(Object.keys(ACCESS_LEVELS) as (keyof typeof ACCESS_LEVELS)[]).map(level => { const on = person.level === level; return <Radio key={level} testID={`project-level-${level}`} accessibilityState={{ checked: on, disabled: busy || person.owner }} aria-checked={on} disabled={busy || person.owner} onPress={() => { if (!on) void change(() => api.setProjectPerson(account, project.id, { key: person.key }, level)); }} style={({ pressed }) => [styles.choice, pressed && styles.pressed, person.owner && styles.off]}>
            <View style={[styles.dot, on && styles.dotOn]}>{on ? <View style={styles.dotInner} /> : null}</View>
            <View style={styles.copy}><Text style={styles.body}>{ACCESS_LEVELS[level].label}</Text><Text style={styles.detail}>{ACCESS_LEVELS[level].detail}</Text></View>
          </Radio>; })}
        </View>
        {person.id ? <View style={styles.choice}>
          <View style={styles.copy}><Text style={styles.body}>Owner</Text><Text style={styles.detail}>Can do all of this, change who is here and delete the project</Text></View>
          <Toggle testID="project-owner" label={`${person.name} is an owner`} value={person.owner} disabled={busy || self} onValueChange={owner => void change(() => api.setProjectPerson(account, project.id, { key: person.key }, person.level, owner))} />
        </View> : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <ButtonGroup align="between" style={styles.dialogFoot}>
          {self ? <View /> : <Button testID="project-person-remove" kind="danger" label="Remove" accessibilityLabel={`Remove ${person.name} from this project`} disabled={busy} onPress={() => void change(async () => (await api.removeProjectPerson(account, project.id, person.key)).project, onClose)} />}
          <Button kind="secondary" label="Done" onPress={onClose} />
        </ButtonGroup>
      </View>
    </View>
  </Modal>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  head: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  next: { marginTop: space.md },
  section: { ...typography.label, color: colors.muted },
  act: { marginRight: -space.md },
  words: { borderRadius: radius.sm },
  body: { ...typography.body, color: colors.ink },
  nothing: { ...typography.body, color: colors.muted },
  row: { flexDirection: "row", alignItems: "center" },
  file: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.xs },
  pressed: { backgroundColor: colors.surface },
  name: { ...typography.body, ...nameDirection, color: colors.ink, flex: 1, minWidth: 0 },
  detail: { ...typography.caption, color: colors.muted },
  search: { ...controls.input, marginBottom: space.xs },
  foot: { alignSelf: "flex-start", marginLeft: -space.md, marginTop: space.md },
  error: { ...typography.caption, color: colors.red, paddingVertical: space.xs },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.scrim },
  scrimWide: { justifyContent: "flex-start", alignItems: "flex-end", backgroundColor: "transparent", paddingTop: space.xxl + space.xs, paddingHorizontal: space.xs },
  panel: { backgroundColor: colors.background, paddingTop: space.xs },
  panelWide: { width: 360, maxHeight: "85%", borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, boxShadow: `0 8px 32px ${colors.scrim}` },
  panelPhone: { maxHeight: "90%", borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingBottom: space.lg },
  panelHead: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.md },
  panelBody: { paddingHorizontal: space.md, paddingBottom: space.md },
  title: { ...typography.heading, color: colors.ink, flex: 1, minWidth: 0 },
  dialogScrim: { flex: 1, justifyContent: "center", alignItems: "center", padding: space.side, backgroundColor: colors.scrim },
  dialog: { width: "100%", maxWidth: 440, maxHeight: "100%", padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.background },
  dialogBig: { maxWidth: 640 },
  dialogTitle: { ...typography.heading, color: colors.ink, marginBottom: space.xs },
  help: { ...typography.body, color: colors.muted, marginBottom: space.sm },
  reading: { maxHeight: 420 },
  input: controls.input,
  inputBig: { ...controls.inputMultiline, height: 280, flexShrink: 1 },
  dialogFoot: { marginTop: space.md },
  choice: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs },
  copy: { flex: 1, minWidth: 0 },
  off: { opacity: 0.5 },
  dot: { width: 20, height: 20, borderRadius: radius.pill, borderWidth: 2, borderColor: colors.borderStrong, alignItems: "center", justifyContent: "center" },
  dotOn: { borderColor: colors.primary },
  dotInner: { width: 10, height: 10, borderRadius: radius.pill, backgroundColor: colors.primary },
}));
