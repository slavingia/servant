import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Animated, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from "react-native";
import { AppFrame, EditsTray, useAppFrame } from "./AppFrame";
import { AppIcon, type AppIconName } from "./AppIcon";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { contextMenuSupported, useContextMenu, type ContextMenuItem } from "./ContextMenu";
import { cleanPreviewPath, type PreviewChanges, type PreviewMode, type PreviewSpot } from "../lib/app-preview";
import { LIVE_DISCARD_CONFIRM, LIVE_PANE, LIVE_PANE_MIN, liveCommentAsk, liveEditsAsk, liveFixAsk, liveFrame, liveHint, liveMergeConfirm, liveMergeLabel, liveMergeOff, livePollMs, liveSize, liveSizeSwitch, liveSrc, liveStatus, type LiveSize } from "../lib/live-preview";
import { api, ServerError, type Account, type LiveState } from "../lib/server";
import { createThemedStyles, pressedDim, radius, space, typography, useTheme } from "../lib/theme";

// A live prototype's panel (docs/live-prototyping.md): the project's app, running from its development server in
// this chat's own checkout, at phone size beside the conversation. It changes by itself a moment after the agent
// saves a file. One toolbar holds everything: Comment and Edit (neither on means the app is simply used), a menu, and
// the button that lands the work. Comments and edits come from the frame (AppFrame.tsx); what they produce
// is sent as a message in this chat. The panel starts the development server when the chat is opened and shows how far along it
// is; one that stopped for lack of use is started again with a button, not by a panel left open. One that stopped because
// the server was restarted comes back by itself.
// With `projectId` instead of a chat, it is the project's preview of local main: the app running from the server's own
// checkout, which nobody merges or discards.
export function LivePreview({ account, chatId, projectId, stacked, readOnly, hidden, onAsk, onState, onSize }: {
  account: Account; chatId?: string; projectId?: string;
  /** A phone: the panel takes the whole chat screen, under the Chat and Preview tabs. */
  stacked: boolean;
  /** Someone else's chat: look and use, but nothing is sent to the agent. */
  readOnly: boolean;
  /** Kept mounted but out of sight (the Chat tab on a phone), so the app does not load again on the way back. */
  hidden?: boolean;
  /** Send this as a message in the chat. */
  onAsk: (text: string) => void;
  onState?: (live: LiveState) => void;
  /** Phone size or full width, so the chat beside it can make room. */
  onSize?: (size: LiveSize) => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const bridge = useAppFrame();
  const [live, setLive] = useState<LiveState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shut, setShut] = useState(false);
  // The frame's address. Set once per start and kept: every ask for one makes a new token, and a new address would
  // load the app again.
  const [src, setSrc] = useState<string | null>(null);
  const [going, setGoing] = useState(false);
  // One line over the app that fades: what clicking does now, that something was sent, why a button is off.
  const [line, setLine] = useState<{ text: string; key: number; mode?: PreviewMode } | null>(null);
  const say = useCallback((text: string | null, mode?: PreviewMode) => setLine(was => (text ? { text, mode, key: (was?.key ?? 0) + 1 } : null)), []);
  const [bar, setBar] = useState(LIVE_PANE);
  const menu = useContextMenu();
  const [touch] = useState(() => !contextMenuSupported());
  const [room, setRoom] = useState({ width: 390, height: 844 });
  // Phone size or the panel's full width: the project's own until someone switches (a responsive app is both).
  const [picked, setPicked] = useState<LiveSize | null>(null);
  // Starting is asked for once: when the chat is opened, and on Start again. After that the panel only looks, so a
  // development server that stopped for lack of use, or failed, stays that way while the panel is merely open.
  const start = useRef(true);
  const revived = useRef(false), closed = useRef(false);
  const last = useRef<LiveState["state"] | null>(null);
  const failed = useRef<number | undefined>(undefined);
  const address = useRef<string | null>(null);
  const told = useRef(onState);
  useEffect(() => { told.current = onState; }, [onState]);
  const show = useCallback((next: string | null) => { address.current = next; setSrc(next); }, []);

  const check = useCallback(async () => {
    try {
      // "open" starts it if it is stopped, tries again for room, and brings this person's address once it runs.
      const open = start.current || last.current === "waiting";
      start.current = false;
      const opening = () => projectId ? api.openProjectLive(account, projectId) : api.openLive(account, chatId ?? "");
      let next = open ? await opening() : projectId ? await api.projectLive(account, projectId) : await api.live(account, chatId ?? "");
      if (next.state === "running" && !next.path && !address.current) next = await opening();
      // Stopped with no reason given: the server itself was restarted. It is started again, once, for whoever has it open.
      if (next.state === "stopped" && !next.stoppedFor && !open && !revived.current) { revived.current = true; next = await opening(); }
      if (next.state === "running") revived.current = false;
      last.current = next.state;
      setLive(next); setError(null); closed.current = false; setShut(false); told.current?.(next);
      // A merge that did not finish is said once, when it is first seen; the chat has the whole story.
      if (next.failed && next.failed.at !== failed.current) say("Merge did not finish. The chat says why");
      failed.current = next.failed?.at;
      if (next.state === "running") { if (next.path && !address.current) show(liveSrc(account.serverUrl, next)); }
      else if (address.current) show(null);
      return next;
    } catch (e) {
      const gone = e instanceof ServerError && (e.status === 404 || e.status === 403);
      // Not theirs to see, or not any more: what was on the screen goes, and asking again would say the same.
      if (gone) { show(null); setLive(null); }
      closed.current = gone; setShut(gone);
      setError(e instanceof ServerError ? e.message : "Check your connection and try again");
      return null;
    }
  }, [account, chatId, projectId, show, say]);

  // Look now, then again after a while: often while the app starts, seldom once it runs.
  const [turn, setTurn] = useState(0);
  const running = live?.state === "running" && !!src;
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      const next = AppState.currentState === "active" ? await check() : null;
      if (!alive) return;
      const wait = next ? livePollMs(next.state, next.changed) : closed.current ? 30_000 : 2000;
      if (wait) timer = setTimeout(() => { void loop(); }, wait);
    };
    void loop();
    return () => { alive = false; if (timer) clearTimeout(timer); };
    // `turn` starts the loop again after Start again or Reload.
  }, [check, turn]);

  // Start again, and Reload: a fresh start of the loop, and a fresh address for the frame.
  const again = () => { start.current = true; show(null); setLive(null); setError(null); setTurn(n => n + 1); };
  // Another screen of the app, at the same address: what comes after "/l/<token>" changes, the token stays.
  const go = (to: string) => { setGoing(false); const base = src?.match(/^(.*?\/l\/[a-f0-9]{32})(?:\/|$)/)?.[1]; if (!base) return; show(`${base}${cleanPreviewPath(to)}`); };
  const said = (text: string) => { onAsk(text); say("Sent to the agent"); };
  const comment = (spot: PreviewSpot, words: string) => said(liveCommentAsk({ spot, comment: words }));
  const edits = (changes: PreviewChanges, note: string) => said(liveEditsAsk({ changes, note }));
  // Discarded edits: the app is loaded again, so the screen shows what the code says.
  const fresh = () => { if (src) show(`${src.split("#")[0]}#${Date.now()}`); };
  const measure = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!width || !height) return; // out of sight behind the Chat tab: the app keeps its size
    setRoom(r => (Math.abs(r.width - width) < 1 && Math.abs(r.height - height) < 1 ? r : { width, height }));
  };

  // Merge and Discard (docs/live-prototyping.md#merge): asked about first, then sent. Merge is answered at once and
  // followed like a start: the loop above looks every two seconds while it is "merging".
  const [asking, setAsking] = useState<"merge" | "discard" | null>(null);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);
  const end = async () => {
    if (!asking || ending) return;
    setEnding(true); setEndError(null);
    try {
      const next = asking === "merge" ? await api.mergeLive(account, chatId ?? "") : await api.discardLive(account, chatId ?? "");
      last.current = next.state;
      if (next.state !== "running") show(null);
      setLive(next); told.current?.(next); setAsking(null); setTurn(n => n + 1);
    } catch (e) { setEndError(e instanceof ServerError ? e.message : "Check your connection and try again"); }
    finally { setEnding(false); }
  };
  const confirm = asking === "merge" ? liveMergeConfirm(live ?? { workflow: "main" }, live?.projectName) : LIVE_DISCARD_CONFIRM;
  const ended = live?.state === "merged" || live?.state === "discarded";
  const merging = live?.state === "merging";
  const landing = !!chatId && !!live && !ended;
  const off = liveMergeOff(live);
  // The last answer may be a few seconds old, and the agent may have just saved: a press asks again before it says no.
  const look = async () => { const next = await check(); const still = liveMergeOff(next ?? live); if (still) say(still); else { setEndError(null); setAsking("merge"); } };
  const { mode } = bridge;

  const status = liveStatus(live, error, { main: !!projectId, shut });
  const size = liveSize(picked, live), other = liveSizeSwitch(size);
  useEffect(() => { onSize?.(size); }, [size, onSize]);
  const frame = liveFrame(room, size, { stacked });
  // One of the two at a time, and what clicking does now is said as it changes.
  const toggle = (to: "comment" | "edit") => { const next = mode === to ? "use" : to; bridge.pick(next); say(liveHint(next, { touch }), next); };
  // What clicking does goes at once when that is over, or when something was clicked.
  const passing = line && (!line.mode || (line.mode === mode && !bridge.spot)) ? line : null;
  const canDiscard = landing && !merging && !!live.canDiscard;
  const items = (): ContextMenuItem[] => [
    ...(running ? [{ label: "Reload", onPress: again }, { label: "Go to a screen", onPress: () => setGoing(true) }] : []),
    // On a phone the panel is already phone-sized: there is nothing wider to switch to.
    ...(running && (!stacked || room.width >= LIVE_PANE) ? [{ label: other.label, onPress: () => { bridge.setSpot(null); setPicked(other.to); } }] : []),
    ...(canDiscard ? [...(running ? [{ separator: true as const }] : []), { label: "Discard changes", destructive: true, onPress: () => { setEndError(null); setAsking("discard" as const); } }] : []),
  ];
  // Icons only where there is room for them: a phone, and a panel squeezed by a small window, keep the words.
  const tight = bar < 420;
  const land = liveMergeLabel(live);
  return <View testID="live-preview" style={[styles.pane, chatId && !stacked && (size === "desktop" ? styles.paneFull : styles.paneBeside), stacked && styles.paneStacked, hidden && styles.hidden]}>
    <View testID="live-bar" style={[styles.bar, stacked && styles.barStacked]} onLayout={e => { const { width } = e.nativeEvent.layout; if (width) setBar(width); }}>
      {readOnly || shut ? <Text accessibilityRole="header" style={styles.title}>Preview</Text> : <>
        <Tool testID="preview-mode-comment" icon={tight ? undefined : "chat"} label="Comment" on={mode === "comment"} disabled={!running} onPress={() => toggle("comment")} />
        <Tool testID="preview-mode-edit" icon={tight ? undefined : "pencil"} label="Edit" on={mode === "edit"} disabled={!running} onPress={() => toggle("edit")} />
      </>}
      {running || canDiscard ? <MenuTool open={menu.open} onOpen={at => menu.openAt(at, items())} /> : null}
      <View style={styles.grow} />
      {landing ? <Button testID="live-merge" label={bar < 350 ? liveMergeLabel(live, { short: true }) : land} accessibilityLabel={off ? `${land}. ${off}` : land} compact busy={merging} disabled={!!off}
        onWhy={pressed => { if (pressed) void look(); else say(off); }} onPress={() => { setEndError(null); setAsking("merge"); }} style={styles.land} /> : null}
    </View>
    {menu.menu}
    <View style={styles.stage} onLayout={measure}>
      {running && src
        ? <AppFrame bridge={bridge} src={src} title="Live preview" {...frame} onComment={readOnly ? () => {} : comment} />
        : <View testID="live-status" accessibilityLiveRegion="polite" style={styles.status}>
          {status.busy ? <ActivityIndicator color={colors.blue} /> : null}
          <Text style={styles.statusLine}>{status.line}</Text>
          {status.detail ? <ScrollView style={styles.detailScroll}><Text selectable style={styles.statusDetail}>{status.detail}</Text></ScrollView> : null}
          {status.again && !ended ? <View style={styles.statusActions}>
            <Button testID="live-start" label="Start again" kind="secondary" compact onPress={again} />
            {status.fix && !readOnly ? <Button testID="live-fix" label="Ask the agent to fix it" compact onPress={() => said(liveFixAsk(live?.error))} /> : null}
          </View> : null}
        </View>}
      <View testID="live-hint" accessibilityLiveRegion="polite" style={styles.over}>
        {passing ? <PassingLine key={passing.key} text={passing.text} onGone={() => setLine(was => (was?.key === passing.key ? null : was))} /> : null}
      </View>
    </View>
    {running && !readOnly ? <EditsTray bridge={bridge} onSend={edits} onDiscard={fresh} /> : null}
    {going ? <GoToScreen page={bridge.page} onGo={go} onClose={() => setGoing(false)} /> : null}
    <ConfirmDialog visible={!!asking} title={confirm.title} description={confirm.description} confirmLabel={confirm.confirmLabel} destructive={asking === "discard"}
      busy={ending} error={endError} onConfirm={() => { void end(); }} onCancel={() => { if (!ending) setAsking(null); }} />
  </View>;
}

/** A control of the toolbar: words in a pill that fills while it is on, inside a 44-point target. */
function Tool({ label, icon, on, disabled, onPress, testID }: { label: string; icon?: AppIconName; on: boolean; disabled?: boolean; onPress: () => void; testID?: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const color = disabled ? colors.muted : on ? colors.blueDark : colors.ink;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} aria-pressed={on} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.tool, disabled && styles.toolOff, pressed && pressedDim]}>
    <View style={[styles.pill, on && styles.pillOn]}>
      {icon ? <AppIcon name={icon} size={16} color={color} /> : null}
      <Text style={[styles.toolText, { color }]}>{label}</Text>
    </View>
  </Pressable>;
}

/** The ••• at the end of them. The menu opens under it. */
function MenuTool({ open, onOpen }: { open: boolean; onOpen: (at: { x: number; y: number }) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const button = useRef<ComponentRef<typeof View>>(null);
  return <Pressable ref={button} testID="live-menu" accessibilityRole="button" accessibilityLabel="More for the preview" aria-haspopup="menu" aria-expanded={open}
    onPress={() => button.current?.measureInWindow((x, y, _width, height) => onOpen({ x, y: y + height }))} style={({ pressed }) => [styles.tool, pressed && pressedDim]}>
    <AppIcon name="more" size={18} color={colors.ink} />
  </Pressable>;
}

/** One line over the app. It fades by itself and never takes a click. */
const LINE_MS = 4000;
function PassingLine({ text, onGone }: { text: string; onGone: () => void }) {
  const styles = useStyles();
  const [opacity] = useState(() => new Animated.Value(1));
  const gone = useRef(onGone);
  useEffect(() => { gone.current = onGone; }, [onGone]);
  useEffect(() => {
    const fade = Animated.timing(opacity, { toValue: 0, delay: LINE_MS, duration: 400, useNativeDriver: Platform.OS !== "web" });
    fade.start(({ finished }) => { if (finished) gone.current(); });
    return () => fade.stop();
  }, [opacity]);
  return <Animated.View style={[styles.passing, { opacity }]}><Text style={styles.passingText}>{text}</Text></Animated.View>;
}

/** Another screen of the app, by its path. */
function GoToScreen({ page, onGo, onClose }: { page: string; onGo: (to: string) => void; onClose: () => void }) {
  const styles = useStyles();
  const [to, setTo] = useState(page);
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.scrim}>
      <View accessibilityViewIsModal style={styles.dialog}>
        <Text accessibilityRole="header" style={styles.dialogTitle}>Go to a screen</Text>
        <Text style={styles.dialogNote}>Its address in the app, such as /settings. You are on this one now.</Text>
        <TextInput testID="live-go" accessibilityLabel="The screen's address in the app" value={to} onChangeText={setTo} onSubmitEditing={() => onGo(to)} returnKeyType="go" autoFocus selectTextOnFocus autoCapitalize="none" autoCorrect={false} style={styles.dialogInput} />
        <View style={styles.dialogActions}>
          <Button label="Cancel" kind="secondary" onPress={onClose} />
          <Button testID="live-go-button" label="Go" onPress={() => onGo(to)} />
        </View>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  pane: { flex: 1, minWidth: LIVE_PANE_MIN, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line, backgroundColor: colors.surface },
  // Beside the chat: its own width, and the first to give way in a small window. At full width it takes all the chat leaves.
  paneBeside: { flexGrow: 0, flexShrink: 1000, flexBasis: LIVE_PANE },
  paneFull: { flexGrow: 1, flexShrink: 1, flexBasis: LIVE_PANE },
  paneStacked: { minWidth: 0, borderLeftWidth: 0 },
  hidden: { display: "none" },
  bar: { flexDirection: "row", alignItems: "center", gap: space.xxs, height: 52, paddingHorizontal: space.xs, backgroundColor: colors.background, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  barStacked: { height: 48 },
  title: { ...typography.bodyStrong, color: colors.ink, paddingHorizontal: space.xxs },
  grow: { flex: 1 },
  tool: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  toolOff: { opacity: 0.6 },
  pill: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.xs, borderRadius: radius.pill },
  pillOn: { backgroundColor: colors.blueSoft },
  toolText: { ...typography.captionStrong },
  land: { paddingHorizontal: space.sm, flexShrink: 1, minWidth: 0 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 0, overflow: "hidden" },
  over: { position: "absolute", left: space.sm, right: space.sm, bottom: space.stack, alignItems: "center", pointerEvents: "none" },
  passing: { maxWidth: "100%", paddingVertical: space.xs, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: colors.ink },
  passingText: { ...typography.caption, color: colors.background, textAlign: "center" },
  status: { alignItems: "center", gap: space.xs, maxWidth: 400, maxHeight: "100%", paddingHorizontal: space.side, paddingVertical: space.sm },
  statusLine: { ...typography.bodyStrong, color: colors.ink, textAlign: "center" },
  detailScroll: { flexGrow: 0, flexShrink: 1, maxHeight: 240 },
  statusDetail: { ...typography.caption, color: colors.muted, textAlign: "center" },
  statusActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.xs, marginTop: space.xs },
  scrim: { flex: 1, justifyContent: "center", alignItems: "center", padding: space.side, backgroundColor: colors.scrim },
  dialog: { width: "100%", maxWidth: 420, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.background },
  dialogTitle: { ...typography.heading, color: colors.ink },
  dialogNote: { ...typography.caption, color: colors.muted, marginTop: space.xs, marginBottom: space.sm },
  dialogInput: controls.input,
  dialogActions: { flexDirection: "row", justifyContent: "flex-end", gap: space.xs, marginTop: space.md },
}));
