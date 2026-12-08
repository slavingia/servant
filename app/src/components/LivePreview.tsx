import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from "react-native";
import { AppFrame, EditsTray, ModeSegments, PREVIEW_MODES, useAppFrame } from "./AppFrame";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { cleanPreviewPath, type PreviewChanges, type PreviewSpot } from "../lib/app-preview";
import { LIVE_DISCARD_CONFIRM, liveCommentAsk, liveEditsAsk, liveFrame, liveMergeConfirm, liveMergeLabel, liveMergeNote, livePollMs, liveSize, liveSizeSwitch, liveSrc, liveStatus, type LiveSize } from "../lib/live-preview";
import { api, ServerError, type Account, type LiveState } from "../lib/server";
import { createThemedStyles, space, typography, useTheme } from "../lib/theme";

// A live prototype's panel (docs/live-prototyping.md): the project's app, running from its development server in
// this chat's own checkout, at phone size beside the conversation. It changes by itself a moment after the agent
// saves a file. Use, Comment and Edit work as they do in App preview (AppFrame.tsx); what they produce is sent as a
// message in this chat. The panel starts the development server when the chat is opened and shows how far along it
// is; one that stopped for lack of use is started again with a button, not by a panel left open.
// With `projectId` instead of a chat, it is the project's preview of local main: the app running from the server's own
// checkout, which nobody merges or discards.
export function LivePreview({ account, chatId, projectId, stacked, readOnly, hidden, onAsk, onState }: {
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
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const bridge = useAppFrame();
  const [live, setLive] = useState<LiveState | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The frame's address. Set once per start and kept: every ask for one makes a new token, and a new address would
  // load the app again.
  const [src, setSrc] = useState<string | null>(null);
  const [goTo, setGoTo] = useState("");
  const [sent, setSent] = useState(false);
  const [room, setRoom] = useState({ width: 390, height: 844 });
  // Phone size or the panel's full width: the project's own until someone switches (a responsive app is both).
  const [picked, setPicked] = useState<LiveSize | null>(null);
  // Starting is asked for once: when the chat is opened, and on Start again. After that the panel only looks, so a
  // development server that stopped for lack of use, or failed, stays that way while the panel is merely open.
  const start = useRef(true);
  const last = useRef<LiveState["state"] | null>(null);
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
      last.current = next.state;
      setLive(next); setError(null); told.current?.(next);
      if (next.state === "running") { if (next.path && !address.current) show(liveSrc(account.serverUrl, next)); }
      else if (address.current) show(null);
      return next;
    } catch (e) {
      setError(e instanceof ServerError ? e.message : "Check your connection and try again");
      return null;
    }
  }, [account, chatId, projectId, show]);

  // Look now, then again after a while: often while the app starts, seldom once it runs.
  const [turn, setTurn] = useState(0);
  const running = live?.state === "running" && !!src;
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      const next = AppState.currentState === "active" ? await check() : null;
      if (!alive) return;
      const wait = next ? livePollMs(next.state) : 2000;
      if (wait) timer = setTimeout(() => { void loop(); }, wait);
    };
    void loop();
    return () => { alive = false; if (timer) clearTimeout(timer); };
    // `turn` starts the loop again after Start again or Reload.
  }, [check, turn]);

  // Start again, and Reload: a fresh start of the loop, and a fresh address for the frame.
  const again = () => { start.current = true; show(null); setLive(null); setError(null); setTurn(n => n + 1); };
  // Another screen of the app, at the same address: what comes after "/l/<token>" changes, the token stays.
  const go = () => { const base = src?.match(/^(.*?\/l\/[a-f0-9]{32})(?:\/|$)/)?.[1]; if (!base) return; show(`${base}${cleanPreviewPath(goTo)}`); setGoTo(""); };
  const said = (text: string) => { onAsk(text); setSent(true); setTimeout(() => setSent(false), 4000); };
  const comment = (spot: PreviewSpot, words: string) => said(liveCommentAsk({ spot, comment: words }));
  const edits = (changes: PreviewChanges, note: string) => said(liveEditsAsk({ changes, note }));
  // Discarded edits: the app is loaded again, so the screen shows what the code says.
  const fresh = () => { if (src) show(`${src.split("#")[0]}#${Date.now()}`); };
  const measure = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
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
  const mergeNote = liveMergeNote(live);
  const canEnd = !!live && live.state !== "merging" && (live.canMerge || live.canDiscard);

  const status = liveStatus(live, error, { main: !!projectId });
  const size = liveSize(picked, live), other = liveSizeSwitch(size);
  const dims = liveFrame({ width: room.width - space.lg * 2, height: room.height - space.lg * 2 }, size);
  const ended = live?.state === "merged" || live?.state === "discarded";
  const hint = sent ? "Sent to the agent" : PREVIEW_MODES.find(m => m.key === bridge.mode)!.hint;
  const reload = <Button testID="live-reload" label="Reload" kind="link" compact onPress={again} />;
  // On a phone the panel is already phone-sized: there is nothing wider to switch to.
  const resize = stacked ? null : <Button testID="live-size" label={other.label} kind="link" compact onPress={() => setPicked(other.to)} />;
  return <View testID="live-preview" style={[styles.pane, stacked && styles.paneStacked, hidden && styles.hidden]}>
    <View style={styles.bar}>
      {running && !readOnly ? <ModeSegments bridge={bridge} compact /> : <Text accessibilityRole="header" style={styles.title}>Preview</Text>}
      {running ? <View style={styles.goRow}>
        <TextInput testID="live-go" accessibilityLabel="Go to a screen in the app" value={goTo} onChangeText={setGoTo} onSubmitEditing={go} returnKeyType="go" autoCapitalize="none" autoCorrect={false}
          placeholder={bridge.page} placeholderTextColor={colors.muted} style={styles.goInput} />
        {/* A phone has no room for the button: the keyboard's Go does it. */}
        {stacked ? null : <Button label="Go" kind="secondary" compact onPress={go} />}
      </View> : <View style={styles.grow} />}
      {running ? resize : null}
      {running && !(stacked && !readOnly) ? reload : null}
    </View>
    {/* On a phone the bar has no room for Reload: it sits at the end of the line under it. */}
    {running && !readOnly ? <View style={styles.hintRow}>
      <Text testID="live-hint" accessibilityLiveRegion="polite" style={styles.hint}>{hint}</Text>
      {stacked ? reload : null}
    </View> : null}
    <View style={styles.stage} onLayout={measure}>
      {running && src
        ? <AppFrame bridge={bridge} src={src} title="Live preview" width={dims.width} height={dims.height} onComment={readOnly ? () => {} : comment} />
        : <View testID="live-status" accessibilityLiveRegion="polite" style={styles.status}>
          {status.busy ? <ActivityIndicator color={colors.blue} /> : null}
          <Text style={styles.statusLine}>{status.line}</Text>
          {status.detail ? <Text selectable style={styles.statusDetail}>{status.detail}</Text> : null}
          {status.again && !ended ? <Button testID="live-start" label="Start again" kind="secondary" compact onPress={again} style={styles.startButton} /> : null}
        </View>}
    </View>
    {running && !readOnly ? <EditsTray bridge={bridge} onSend={edits} onDiscard={fresh} /> : null}
    {canEnd || mergeNote ? <View testID="live-finish" style={styles.finish}>
      <Text testID="live-finish-note" style={styles.finishNote}>{mergeNote ?? (live?.workflow === "pr" ? "Happy with it? Open a pull request" : "Happy with it? Merge it to main")}</Text>
      {live?.canDiscard ? <Button testID="live-discard" label="Discard" kind="danger" compact onPress={() => { setEndError(null); setAsking("discard"); }} /> : null}
      {live?.canMerge ? <Button testID="live-merge" label={liveMergeLabel(live)} compact onPress={() => { setEndError(null); setAsking("merge"); }} /> : null}
    </View> : null}
    <ConfirmDialog visible={!!asking} title={confirm.title} description={confirm.description} confirmLabel={confirm.confirmLabel} destructive={asking === "discard"}
      busy={ending} error={endError} onConfirm={() => { void end(); }} onCancel={() => { if (!ending) setAsking(null); }} />
  </View>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  pane: { flex: 1, minWidth: 320, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line, backgroundColor: colors.surface },
  paneStacked: { minWidth: 0, borderLeftWidth: 0 },
  hidden: { display: "none" },
  bar: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs, paddingHorizontal: space.side, paddingVertical: space.xs, minHeight: 56, backgroundColor: colors.background, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  title: { ...typography.bodyStrong, color: colors.ink },
  grow: { flex: 1 },
  goRow: { flexDirection: "row", alignItems: "center", gap: space.xs, flexGrow: 1, flexBasis: 140, minWidth: 140 },
  goInput: { ...controls.input, minHeight: 44, flex: 1, minWidth: 0 },
  hintRow: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.side, paddingVertical: space.xs, backgroundColor: colors.background, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  hint: { ...typography.caption, color: colors.muted, flex: 1, minWidth: 0 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg, minHeight: 0 },
  status: { alignItems: "center", gap: space.xs, maxWidth: 360, paddingHorizontal: space.side },
  statusLine: { ...typography.bodyStrong, color: colors.ink, textAlign: "center" },
  statusDetail: { ...typography.caption, color: colors.muted, textAlign: "center" },
  startButton: { marginTop: space.xs },
  finish: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.side, paddingVertical: space.xs, minHeight: 56, backgroundColor: colors.background, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  finishNote: { ...typography.caption, color: colors.muted, flex: 1, minWidth: 0 },
}));
