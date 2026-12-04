import { createElement, useCallback, useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Button } from "./Button";
import { boxPlace, changesLine, parsePreviewMessage, type PreviewChanges, type PreviewMode, type PreviewSpot } from "../lib/app-preview";
import { createThemedStyles, radius, space, typography, useTheme, pressedDim } from "../lib/theme";

// A project's app in a frame, with the bridge the server puts in its pages (server/app-preview.mjs): Use it as
// normal, Comment on anything, or Edit words and styles right on the screen. Two screens show an app this way and
// share everything here: App preview (an export of main, docs/app-preview.md) and a live prototype's panel in its
// chat (the app's development server, docs/live-prototyping.md). What a comment or a set of edits becomes is theirs
// to decide: a new chat for the first, a message in this chat for the second.
let NativeWebView: any = null;
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the module is missing in older builds, so it cannot be a static import
if (Platform.OS !== "web") { try { NativeWebView = require("react-native-webview").WebView; } catch { NativeWebView = null; } }
/** Whether this build can show an app in a frame at all (older native builds have no web view). */
export const canShowAppFrame = Platform.OS === "web" || !!NativeWebView;

export const PREVIEW_MODES: { key: PreviewMode; label: string; hint: string }[] = [
  { key: "use", label: "Use", hint: "Use the app as normal. Right-click anything to comment on it" },
  { key: "comment", label: "Comment", hint: "Click anything to ask the agent about it" },
  { key: "edit", label: "Edit", hint: "Click words to change them. A bar above them changes size, spacing and color" },
];

/** What the page in the frame has said, and what it has been told: its mode, its page, a spot to comment on, edits. */
export function useAppFrame() {
  const [mode, setMode] = useState<PreviewMode>("use");
  const [page, setPage] = useState("/");
  const [spot, setSpot] = useState<PreviewSpot | null>(null);
  const [comment, setComment] = useState("");
  const [changes, setChanges] = useState<PreviewChanges | null>(null);
  const [note, setNote] = useState("");
  // The frame element, once AppFrame has mounted it.
  const [frame, setFrame] = useState<any>(null);
  // How many times the page has said it is ready: it forgets its mode on every full load, so it is told again.
  const [loads, setLoads] = useState(0);

  // Tell the page which mode it's in, whenever that changes and whenever the page has loaded again.
  useEffect(() => {
    if (!frame) return;
    if (Platform.OS === "web") frame.contentWindow?.postMessage(JSON.stringify({ servant: "app-preview-mode", mode }), "*");
    else frame.injectJavaScript(`window.__servantMode && window.__servantMode(${JSON.stringify(mode)}); true;`);
  }, [frame, mode, loads]);
  const pick = (m: PreviewMode) => { setMode(m); setSpot(null); if (m !== "edit") setChanges(null); };

  const handle = useCallback((raw: unknown) => {
    const m = parsePreviewMessage(raw);
    if (!m) return;
    if (m.type === "ready" || m.type === "page") { setPage(m.page); setSpot(null); if (m.type === "ready") setLoads(n => n + 1); }
    else if (m.type === "at") { setSpot(m); setComment(""); }
    else if (m.type === "edits") setChanges(m.edits.length || m.styles.length ? m : null);
  }, []);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const listen = (e: MessageEvent) => { if (frame && e.source === frame.contentWindow) handle(e.data); };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [frame, handle]);

  return { mode, pick, page, spot, setSpot, comment, setComment, changes, setChanges, note, setNote, attach: setFrame, handle };
}
export type AppFrameState = ReturnType<typeof useAppFrame>;

/** Use, Comment, Edit: what clicking in the app does. */
export function ModeSegments({ bridge, compact = false }: { bridge: AppFrameState; compact?: boolean }) {
  const styles = useStyles();
  return <View accessibilityRole="radiogroup" accessibilityLabel="What clicking does" style={styles.segments}>
    {PREVIEW_MODES.map(m => <Pressable key={m.key} testID={`preview-mode-${m.key}`} accessibilityRole="radio" accessibilityState={{ checked: bridge.mode === m.key }} aria-checked={bridge.mode === m.key}
      onPress={() => bridge.pick(m.key)} style={({ pressed }) => [styles.segment, compact && styles.segmentCompact, bridge.mode === m.key && styles.segmentOn, pressed && pressedDim]}>
      <Text style={[styles.segmentText, bridge.mode === m.key && styles.segmentTextOn]}>{m.label}</Text>
    </Pressable>)}
  </View>;
}

/**
 * The app at a device's size, with the box that opens where someone commented. `ask` is what its button says and
 * `onComment` what happens to the comment.
 */
export function AppFrame({ bridge, src, title, width, height, ask = "Ask the agent", onComment }: { bridge: AppFrameState; src: string; title: string; width: number; height: number; ask?: string; onComment: (spot: PreviewSpot, comment: string) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { spot, comment, handle, attach } = bridge;
  // The frame element is kept here, where it mounts, and handed to the bridge once it is there.
  const [frame, setFrame] = useState<any>(null);
  useEffect(() => { attach(frame); }, [attach, frame]);
  const box = spot ? boxPlace(spot, { width, height }) : null;
  const send = () => { if (!spot || !comment.trim()) return; onComment(spot, comment); bridge.setSpot(null); bridge.setComment(""); };
  return <View testID="app-preview-frame" style={[styles.device, { width, height }]}>
    {Platform.OS !== "web"
      ? NativeWebView ? <NativeWebView ref={setFrame} key={src} source={{ uri: src }} style={{ flex: 1 }} startInLoadingState setSupportMultipleWindows={false} onMessage={(e: { nativeEvent: { data: string } }) => handle(e.nativeEvent.data)} /> : <Text style={styles.empty}>Update the app to see this</Text>
      : createElement("iframe", { ref: setFrame, key: src, src, title, style: { flex: 1, width: "100%", height: "100%", border: 0, backgroundColor: colors.background }, sandbox: "allow-scripts allow-forms allow-popups allow-modals" })}
    {spot && box ? <View testID="preview-comment" style={[styles.box, { left: box.left, top: box.top, width: box.width }]}>
      <Text style={styles.boxTitle}>{spot.anchor ? `About "${spot.anchor.length > 60 ? `${spot.anchor.slice(0, 60)}…` : spot.anchor}"` : "About this spot"}</Text>
      <TextInput testID="preview-comment-text" accessibilityLabel="Your comment" value={comment} onChangeText={bridge.setComment} autoFocus multiline maxLength={2000}
        placeholder="What should change?" placeholderTextColor={colors.muted} style={styles.boxInput} />
      <View style={styles.boxRow}>
        <Button label="Cancel" kind="link" compact onPress={() => bridge.setSpot(null)} />
        <Button testID="preview-comment-send" label={ask} compact disabled={!comment.trim()} onPress={send} />
      </View>
    </View> : null}
  </View>;
}

/** Under the app while there are edits made on the screen: how many, a note to add, and send or discard. */
export function EditsTray({ bridge, onSend, onDiscard }: { bridge: AppFrameState; onSend: (changes: PreviewChanges, note: string) => void; onDiscard: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { changes, note } = bridge;
  if (bridge.mode !== "edit" || !changes) return null;
  return <View testID="preview-changes" style={styles.tray}>
    <Text style={styles.trayTitle}>{changesLine(changes)}</Text>
    <TextInput accessibilityLabel="Anything to add for the agent" value={note} onChangeText={bridge.setNote} placeholder="Anything to add (optional)" placeholderTextColor={colors.muted} style={styles.input} />
    <View style={styles.boxRow}>
      <Button label="Discard" kind="danger" compact onPress={() => { bridge.setChanges(null); onDiscard(); }} />
      <Button testID="preview-changes-send" label="Send to the agent" compact onPress={() => { onSend(changes, note); bridge.setChanges(null); bridge.setNote(""); }} />
    </View>
  </View>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  empty: { ...typography.body, color: colors.muted, margin: space.side },
  segments: { flexDirection: "row", backgroundColor: colors.surface, borderRadius: radius.pill, padding: space.xxs },
  segment: { minHeight: 44, minWidth: 72, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, paddingHorizontal: space.sm },
  segmentCompact: { minWidth: 56 },
  segmentOn: { backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  segmentText: { ...typography.captionStrong, color: colors.muted },
  segmentTextOn: { color: colors.ink },
  device: { maxWidth: "100%", borderRadius: radius.xl, overflow: "hidden", borderWidth: space.xs, borderColor: colors.ink, backgroundColor: colors.background },
  box: { position: "absolute", padding: space.sm, gap: space.xs, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background, boxShadow: `0 10px 28px -6px ${colors.scrim}` } as object,
  boxTitle: { ...typography.captionStrong, color: colors.ink },
  boxInput: { ...controls.input, minHeight: 88, textAlignVertical: "top" },
  boxRow: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space.xs },
  input: { ...controls.input, minHeight: 44 },
  tray: { padding: space.side, gap: space.xs, backgroundColor: colors.background, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  trayTitle: { ...typography.bodyStrong, color: colors.ink },
}));
