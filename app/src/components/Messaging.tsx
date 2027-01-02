import { useId, useLayoutEffect, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { accountId, type Person, type Upload } from "../lib/server";
import { useDictation } from "../lib/dictation";
import { insertDictation } from "../lib/dictation-text";
import { activeMention, agentMentionNames, AGENT_HANDLES, hasMention, insertMention, mentionMatches, mentionParts, mentionText } from "../lib/mentions";
import { caretAfterDraft, type DraftBox } from "../lib/composer-caret";
import { queuedMessage, slashMatches } from "../lib/slash-commands";
import { SUGGESTIONS_MAX_HEIGHT, SUGGESTION_ROW_HEIGHT, activeOption, suggestionKey, suggestionsHeight } from "../lib/suggestion-list";
import { backInBox } from "../lib/send-queue";
import { newSendTouch, pressed, touchDown, touchHeld, touchUp } from "../lib/send-press";
import { useSession } from "../lib/session";
import { usePhotos } from "../lib/photos";
import { useWideLayout } from "../lib/layout";
import { shortTime } from "../lib/time-label";
import { validateAttachmentSelection } from "../lib/media";
import { getDraft, loadDrafts, setDraft } from "../lib/drafts";
import { DraftAttachments, attachmentsFromFiles, pickAttachments, pickDocuments, type DraftAttachment } from "./Attachments";
import { SendBall } from "./SendBall";
import { AppIcon } from "./AppIcon";
import { radius, space, typography, useTheme, createThemedStyles, linkUnderline, pressedDim } from "../lib/theme";
import { initials } from "../lib/initials";

// What picking Agent does: the server always answers a message that names it.
const AGENT_SUGGESTION_DETAIL = "Answers in this chat";

export const when = (ms: number) => shortTime(ms);

const SMALL_AVATAR = 26;
/** A person's photo (`userId`) or initials, or the agent's tile. On the navy band (`onBrand`) the tile is white with
    navy marks, so it does not disappear into the background. */
export function Avatar({ name, agent, size = 34, userId, onBrand }: { name: string; agent?: boolean; size?: number; userId?: string; onBrand?: boolean }) {
  const styles = useStyles();
  const { colors, avatarTones } = useTheme();
  const photo = usePhotos()?.uri(agent ? undefined : userId);
  if (photo) return <Image accessibilityElementsHidden importantForAccessibility="no" source={{ uri: photo }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.subtle }} />;
  // Two initials at 0.4 of a small circle are under 10 points (7 in the sidebar's 18-point avatar); one is legible.
  const small = size < SMALL_AVATAR;
  const letters = initials(name, small ? 1 : 2);
  const tone = avatarTones[Array.from(name).reduce((hash, letter) => (hash * 31 + letter.codePointAt(0)!) >>> 0, 0) % avatarTones.length]!;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[styles.avatar, { width: size, height: size, borderRadius: agent ? radius.sm : size / 2, backgroundColor: agent ? (onBrand ? colors.onBrand : colors.navy) : tone.background }]}
    >
      {agent ? <AppIcon name="sparkles" size={size * 0.5} color={onBrand ? colors.navy : colors.onBrand} /> : <Text style={[styles.avatarText, { fontSize: Math.round(size * (small ? 0.55 : 0.4)), color: tone.foreground }]}>{letters || "?"}</Text>}
    </View>
  );
}

// In a browser, pressing the mouse on a suggestion took focus from the message box. The list then closed a
// quarter second later, so a click held any longer landed on nothing: no mention, and typing went nowhere.
// Keeping the press from moving focus leaves the box focused and the list open until the click lands.
const KEEP_COMPOSER_FOCUS = (Platform.OS === "web" ? { onMouseDown: (event: { preventDefault(): void }) => event.preventDefault() } : {}) as object;

// Keyboard-and-pointer browsers and the Mac app send on Return, like Slack.
// Touch browsers keep Return for new lines and use the send button.
function useEnterSends() {
  const [fine] = useState(() => Platform.OS === "web" && typeof window !== "undefined" && !!window.matchMedia?.("(pointer: fine)").matches);
  return fine;
}

export function Composer({
  placeholder,
  onSend,
  onTyping,
  members = [],
  me = "",
  autoFocus = false,
  mentionAgent = false,
  commands = false,
  holdToQueue = false,
  onStop,
  draftKey: conversationDraftKey,
  chips,
}: {
  /** What this message will be about, beside "+": a project, a preview. */
  chips?: ReactNode;
  placeholder: string;
  /** `how` is "queue" when the message should wait for the reply in progress to finish (a held Send, or "/queue …"). */
  onSend: (text: string, attachments?: Upload[], how?: "queue") => Promise<boolean>;
  members?: Person[];
  me?: string;
  autoFocus?: boolean;
  onTyping?: (text: string) => void;
  // Offer the agent (@agent) in the mention list.
  mentionAgent?: boolean;
  /** "/" commands: the list shows while typing "/…" at the start. */
  commands?: boolean;
  /** The agent is replying: a tap on Send adds the message to that reply, touch and hold sends it after. */
  holdToQueue?: boolean;
  /** With nothing typed, Send becomes Stop while the agent can be stopped. */
  onStop?: () => void;
  /** Keeps the unsent text for this conversation when you leave and come back. */
  draftKey?: string;
}) {
  const styles = useStyles();
  const wide = useWideLayout();
  const { colors } = useTheme();
  const { account } = useSession();
  const draftKey = account && conversationDraftKey ? `account:${accountId(account)}:${account.user.id}:${conversationDraftKey}` : undefined;
  const insets = useSafeAreaInsets();
  // The home-indicator inset only applies when the keyboard is down; above the keyboard the
  // composer should sit flush.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setKeyboard(true));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const [text, setText] = useState(() => draftKey ? getDraft(draftKey) : "");
  // A pending send must not finish after leaving this chat or account.
  const sendScope = useRef(0);
  useLayoutEffect(() => () => { sendScope.current++; }, [draftKey, account?.serverUrl, account?.serverKey, account?.user.id, account?.token]);
  // Counts the saved drafts that arrived after the box opened, so the caret can be put after each (below).
  const [restored, setRestored] = useState(0);
  useEffect(() => {
    if (!draftKey) return;
    let live = true;
    // After a restart the saved copy arrives a moment later; never overwrite typing.
    void loadDrafts().then(() => { const saved = getDraft(draftKey); if (live && saved) { setText(current => current || saved); setRestored(count => count + 1); } });
    return () => { live = false; };
  }, [draftKey]);
  useEffect(() => { if (draftKey) setDraft(draftKey, text); }, [draftKey, text]);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<DraftAttachment[]>([]);
  const [picking, setPicking] = useState(false);
  const [attachmentMenu, setAttachmentMenu] = useState(false);
  const [fileError, setFileError] = useState("");
  const sending = useRef(false);
  // The Send button's touch in progress, and when the last message left (lib/send-press.ts has the rules).
  const touch = useRef(newSendTouch());
  const pick = async (documents: boolean) => {
    if (picking || busy) return;
    setPicking(true);
    setFileError("");
    try {
      const added = documents ? await pickDocuments(files) : await pickAttachments(true, files);
      const next = [...files, ...added];
      validateAttachmentSelection(next);
      setFiles(next);
      setAttachmentMenu(false);
    } catch (e) { setFileError(e instanceof Error ? e.message : "Couldn't select files"); }
    finally { setPicking(false); }
  };
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const filesRef = useRef<DraftAttachment[]>([]);
  useEffect(() => { filesRef.current = files; }, [files]);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const node = input.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    const onPaste = (event: ClipboardEvent) => {
      const pasted = Array.from(event.clipboardData?.files ?? []) as unknown as Blob[];
      if (!pasted.length) return;
      event.preventDefault();
      setFileError("");
      attachmentsFromFiles(pasted, filesRef.current)
        .then((added) => setFiles((current) => { const next = [...current, ...added]; try { validateAttachmentSelection(next); } catch (e) { setFileError(e instanceof Error ? e.message : "Couldn't attach"); return current; } return next; }))
        .catch((e) => setFileError(e instanceof Error ? e.message : "Couldn't attach"));
    };
    node.addEventListener("paste", onPaste);
    return () => node.removeEventListener("paste", onPaste);
  }, []);
  const [selection, setSelection] = useState(() => ({ start: text.length, end: text.length }));
  const [insertedSelection, setInsertedSelection] = useState<{ start: number; end: number } | undefined>(undefined);
  // A saved draft opens with the caret after its last character. In a browser the caret was before its first word, so on coming back to a
  // chat the next words went in front of the draft, and in front of an @mention left in the box (composer-caret.ts).
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const frame = requestAnimationFrame(() => {
      const node = input.current as unknown as (DraftBox & { ownerDocument?: { activeElement?: unknown } }) | null;
      caretAfterDraft(node, !!node && node.ownerDocument?.activeElement === node);
    });
    return () => cancelAnimationFrame(frame);
  }, [restored]);
  const [copiedSelected, setCopiedSelected] = useState(false);
  // The phone's own Copy toolbar did not appear for some people, so highlighted text also gets a Copy button.
  const copySelected = async () => {
    const part = text.slice(selection.start, selection.end);
    if (!part) return;
    try { await Clipboard.setStringAsync(part); setCopiedSelected(true); setTimeout(() => setCopiedSelected(false), 1500); } catch { /* the system toolbar is still there */ }
  };
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const enterSends = useEnterSends();
  const match = focused && !busy ? activeMention(text, selection) : null;
  const suggestions = match ? mentionMatches(members, me, match.query, mentionAgent) : [];
  // @names of people here (and @agent) show in blue as you type: a colored copy of the text sits
  // exactly under a see-through input (inputs can't color part of their text on the web).
  const mentionNames = new Set([...members.map(p => mentionText(p.name).toLowerCase()), ...(mentionAgent ? agentMentionNames() : [])]);
  const slash = commands && focused && !busy ? slashMatches(text) : null;
  // The people or commands on offer are one list, drawn over the conversation just above this box, so the
  // conversation does not move when it opens or closes (lib/suggestion-list.ts). Escape closes it until the
  // text changes; the arrow keys move within the options it shows now.
  const listId = useId();
  const [closedFor, setClosedFor] = useState<string | null>(null);
  // Closed for the text as it stood. Once the text is anything else the list is free to open again, also when
  // the same text is typed a second time.
  if (closedFor !== null && closedFor !== text) setClosedFor(null);
  const [moved, setMoved] = useState<{ options: string; index: number } | null>(null);
  const [listHeight, setListHeight] = useState(SUGGESTIONS_MAX_HEIGHT);
  const options = slash?.length ? `/${slash.map(c => c.name).join(" ")}` : match ? `@${suggestions.map(p => p.id).join(" ")}` : null;
  const movedTo = moved?.options === options ? moved.index : null;
  const list = options === null || closedFor === text ? null : slash?.length
    ? { kind: "command" as const, count: slash.length, active: activeOption("command", slash.length, movedTo) }
    : { kind: "mention" as const, count: suggestions.length, active: activeOption("mention", suggestions.length, movedTo) };
  // An option is shown as the one a key will pick only where a key can pick it: with a keyboard and a pointer.
  const active = list && enterSends ? list.active : -1;
  const activeId = active >= 0 ? `${listId}-${active}` : undefined;
  // The arrow keys can move past what is in view: bring the option they are on into it.
  useEffect(() => {
    if (Platform.OS !== "web" || !activeId || typeof document === "undefined") return;
    (document.getElementById(activeId) as { scrollIntoView?: (how: { block: "nearest" }) => void } | null)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);
  const latest = useRef({ text, selection });
  useLayoutEffect(() => { latest.current = { text, selection }; });
  // A caret placed by picking a mention or a command is handed to the box once, then let go, so the box is the
  // person's again before they type the next letter (a caret that stays controlled fights the keyboard on phones).
  useEffect(() => {
    if (!insertedSelection) return;
    const timer = setTimeout(() => setInsertedSelection(undefined), 80);
    return () => clearTimeout(timer);
  }, [insertedSelection]);
  const choose = (person: Person) => {
    if (!match) return;
    const next = insertMention(text, match, person.name);
    setText(next.text);
    onTyping?.(next.text);
    const caret = { start: next.cursor, end: next.cursor };
    latest.current = { text: next.text, selection: caret };
    setSelection(caret);
    setInsertedSelection(caret);
    input.current?.focus();
  };
  const chooseCommand = (name: string) => {
    const next = `/${name} `;
    setText(next); onTyping?.(next);
    const caret = { start: next.length, end: next.length };
    latest.current = { text: next, selection: caret };
    setSelection(caret); setInsertedSelection(caret);
    input.current?.focus();
  };
  const pickOption = (index: number) => {
    if (list?.kind === "command") { const command = slash?.[index]; if (command) chooseCommand(command.name); }
    else { const person = suggestions[index]; if (person) choose(person); }
  };
  const dictation = useDictation((spoken) => {
    const { text: current, selection: at } = latest.current;
    const next = insertDictation(current, Math.min(at.end, current.length), spoken);
    setText(next.text);
    onTyping?.(next.text);
    const caret = { start: next.cursor, end: next.cursor };
    latest.current = { text: next.text, selection: caret };
    setSelection(caret);
    setInsertedSelection(caret);
  });
  const send = async (how?: "queue") => {
    if (sending.current || picking) return;
    sending.current = true;
    setBusy(true);
    setFileError("");
    let body = "";
    // What goes back in the box if sending fails: the message as typed, "/queue" and all.
    let typedQueue = false;
    const restore = () => typedQueue ? `/queue ${body}` : body;
    const scope = sendScope.current;
    const uploads = files.map(({ name, data, document, width, height }) => document ? { name, data, document } : { name, data, ...(width && height ? { width, height } : {}) });
    try {
      // stop() emits its final transcript asynchronously. The commit callback
      // updates latest synchronously, before finish resolves on the end event.
      // Only dictation can veto a send. A typed draft must never depend on the
      // dictation session being active/foreground (it silently dropped taps).
      if (dictation.listening) {
        if (!await dictation.finish(1200)) { setFileError("Dictation didn't finish. Tap Send again"); return; }
      } else void dictation.finish(0);
      if (scope !== sendScope.current) return;
      body = latest.current.text.trim();
      if (!body && !files.length) return;
      // "/queue fix the title" is a message for after the current reply, not a command to run.
      const later = commands ? queuedMessage(body) : null;
      if (later !== null) {
        if (!later && !files.length) { setFileError("Type your message after /queue"); return; }
        body = later; how = "queue"; typedQueue = true;
      }
      // The words leave the box the moment they are sent, and come back if sending fails.
      setText("");
      touch.current.sentAt = Date.now();
      const ok = await onSend(body, uploads, how);
      if (scope !== sendScope.current) return;
      if (ok) { setFiles([]); setInsertedSelection(undefined); }
      else setText(current => backInBox(current, restore()));
    } catch {
      if (scope !== sendScope.current) return;
      setText(current => backInBox(current, restore()));
      setFileError("Couldn't send. Your draft is saved here; try again");
    }
    finally { sending.current = false; setBusy(false); }
  };
  const highlight = mentionNames.size > 0 && hasMention(text, mentionNames);
  const empty = !text.trim() && !files.length && !dictation.listening;
  const off = empty || busy || picking;
  // With nothing to send while the agent works, the button stops it.
  const canStop = !!onStop && empty && !busy && !picking;
  // Something is ready to go while a reply is running: say that holding the button sends it after instead.
  const holdHint = holdToQueue && !off && !dictation.listening;
  // After swipe typing, iOS can cancel the first touch on Send before it
  // lifts, and the rendered text can trail the native box by a frame. So
  // Send goes on touch down, judged by the latest native text rather than
  // the rendered state. Taps from VoiceOver or a keyboard still use onPress.
  const ready = () => !!latest.current.text.trim() || !!files.length || dictation.listening;
  // While the agent replies (holdToQueue), a tap on Send adds the message to that reply and a hold sends it
  // after, so a touch waits to see which it is. With nothing typed, the same button stops the reply.
  const sendOnPressIn = () => { if (touchDown(touch.current, { ready: !busy && !picking && ready(), holdToQueue, now: Date.now() })) void send(); };
  const sendOnLongPress = () => {
    const act = touchHeld(touch.current, { canStop, now: Date.now() });
    if (act === "stop") { onStop?.(); return; }
    if (act !== "queue") return;
    if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    void send("queue");
  };
  const sendOnPressOut = () => { if (touchUp(touch.current)) void send(); };
  const sendOnPress = () => {
    const act = pressed(touch.current, { ready: ready(), canStop, now: Date.now() });
    if (act === "send") void send();
    else if (act === "stop") onStop?.();
  };
  return (
    <View style={[styles.composerWrap, wide && styles.composerWrapWide, { paddingBottom: wide ? space.md : keyboard ? space.xs : Math.max(insets.bottom, space.xs) }]}
      // How far down the screen this box starts is the room the list has over it.
      onLayout={event => setListHeight(suggestionsHeight(event.nativeEvent.layout.y))}>
      {fileError || dictation.error ? <Text accessibilityRole="alert" style={styles.composerError}>{fileError || dictation.error}</Text> : null}
      {list ? (
        // Over the conversation, its bottom edge on this box's top edge. Nothing in the page makes room for it.
        <View style={[styles.suggestionsAnchor, wide && styles.suggestionsAnchorWide]}>
          <View style={styles.suggestionsCard}>
            <ScrollView nativeID={listId} keyboardShouldPersistTaps="always" style={[styles.suggestions, { maxHeight: listHeight }]} accessibilityRole={Platform.OS === "web" ? "listbox" : undefined}
              accessibilityLabel={list.kind === "command" ? "Commands" : "Mention suggestions"} {...KEEP_COMPOSER_FOCUS}>
              {list.kind === "command" ? slash?.map((c, i) => (
                <Pressable key={c.name} nativeID={`${listId}-${i}`} testID={`command-${c.name}`} accessibilityRole={Platform.OS === "web" ? "option" : "button"} accessibilityLabel={`/${c.name}: ${c.description}`}
                  accessibilityState={{ selected: i === active }} aria-selected={i === active} onPress={() => chooseCommand(c.name)}
                  style={state => [styles.suggestion, (state as { hovered?: boolean }).hovered && styles.suggestionHovered, i === active && styles.suggestionActive, state.pressed && { backgroundColor: colors.surface }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.suggestionName}>/{c.name}{c.hint ? <Text style={styles.suggestionHandle}> {c.hint}</Text> : null}</Text>
                    <Text style={styles.suggestionHandle}>{c.description}</Text>
                  </View>
                </Pressable>
              )) : suggestions.length ? suggestions.map((person, i) => person.agent ? (
                // The agent has its own row: tinted, labelled "Agent", and it says every name that reaches it.
                <Pressable key={person.id} nativeID={`${listId}-${i}`} testID="mention-agent" accessibilityRole={Platform.OS === "web" ? "option" : "button"} accessibilityLabel={`Ask the agent. ${AGENT_SUGGESTION_DETAIL}. Mention it as ${AGENT_HANDLES.map(handle => `@${handle}`).join(", ")}`}
                  accessibilityState={{ selected: i === active }} aria-selected={i === active} onPress={() => choose(person)}
                  style={state => [styles.suggestion, styles.agentSuggestion, (state as { hovered?: boolean }).hovered && styles.suggestionHovered, i === active && styles.suggestionActive, state.pressed && { opacity: 0.8 }]}>
                  <View style={styles.agentAvatar}><AppIcon name="sparkles" size={17} color={colors.onPrimary} /></View>
                  <View style={{ flex: 1, marginLeft: space.sm }}>
                    <Text style={styles.suggestionName}>Agent</Text>
                    <Text style={styles.suggestionHandle}>{AGENT_SUGGESTION_DETAIL}</Text>
                  </View>
                  <Text style={styles.agentSuggestionTag}>@{AGENT_HANDLES[0]}</Text>
                </Pressable>
              ) : (
                <Pressable key={person.id} nativeID={`${listId}-${i}`} testID={`mention-${person.id}`} accessibilityRole={Platform.OS === "web" ? "option" : "button"} accessibilityLabel={`Mention ${person.name}`}
                  accessibilityState={{ selected: i === active }} aria-selected={i === active} onPress={() => choose(person)}
                  style={state => [styles.suggestion, (state as { hovered?: boolean }).hovered && styles.suggestionHovered, i === active && styles.suggestionActive, state.pressed && { backgroundColor: colors.surface }]}>
                  <Avatar name={person.name} userId={person.id} size={30} />
                  <View style={{ flex: 1, marginLeft: space.sm }}><Text style={styles.suggestionName}>{person.name}</Text><Text style={styles.suggestionHandle}>{mentionText(person.name)}</Text></View>
                </Pressable>
              )) : <Text style={styles.noSuggestions}>No matches</Text>}
            </ScrollView>
          </View>
        </View>
      ) : null}
      <View style={[styles.composer, wide && styles.composerWide, focused && (wide ? styles.composerWideFocused : styles.composerFocused)]}>
        <View>
        {highlight ? <Text aria-hidden importantForAccessibility="no-hide-descendants" style={[styles.input, styles.inputMirror]}>
          {mentionParts(text, mentionNames).map((part, i) => part.mention ? <Text key={i} style={styles.mention}>{part.text}</Text> : part.text)}{"\u200b"}
        </Text> : null}
        <TextInput
          ref={input}
          autoFocus={autoFocus}
          testID="composer-input"
          accessibilityLabel={placeholder}
          {...(Platform.OS === "web" && list ? { "aria-autocomplete": "list" as const, "aria-controls": listId, "aria-activedescendant": activeId } : {})}
          value={text}
          onChangeText={(t) => {
            // Browsers don't reliably fire `select` while typing, so read the
            // caret from the textarea; mention suggestions depend on it.
            const node = input.current as unknown as { selectionStart?: unknown; selectionEnd?: unknown } | null;
            if (Platform.OS === "web" && typeof node?.selectionStart === "number" && typeof node.selectionEnd === "number") {
              const caret = { start: node.selectionStart, end: node.selectionEnd };
              latest.current = { ...latest.current, selection: caret };
              setSelection(caret);
            }
            latest.current = { ...latest.current, text: t };
            setText(t);
            setInsertedSelection(undefined);
            onTyping?.(t);
          }}
          selection={insertedSelection}
          onSelectionChange={({ nativeEvent }) => {
            latest.current = { ...latest.current, selection: nativeEvent.selection };
            setSelection(nativeEvent.selection);
          }}
          onFocus={() => { clearTimeout(blurTimer.current); setFocused(true); }}
          // Tapping a name in the mention list blurs the box first; keep the list long enough
          // for that tap to land (otherwise it closes under the finger).
          onBlur={() => { blurTimer.current = setTimeout(() => setFocused(false), 250); }}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          multiline
          style={[styles.input, highlight && styles.inputOverlay]}
          cursorColor={colors.ink}
          selectionColor={Platform.OS === "web" ? undefined : colors.blue}
          onKeyPress={Platform.OS === "web" ? (event) => {
            const key = event.nativeEvent as unknown as KeyboardEvent;
            // While the list is open the arrow keys move in it, Tab and Enter pick from it and Escape closes it.
            const listAction = list ? suggestionKey(key, list, enterSends) : null;
            if (list && listAction) {
              event.preventDefault();
              if (listAction.do === "close") setClosedFor(latest.current.text);
              else if (listAction.do === "move") setMoved({ options: options!, index: listAction.to });
              else pickOption(listAction.index);
              return;
            }
            // Return sends (with the list open it picked from it, above); Shift+Return adds a line.
            if (!enterSends || key.key !== "Enter" || key.shiftKey || key.isComposing) return;
            event.preventDefault();
            void send();
          } : undefined}
          blurOnSubmit={false}
        />
        </View>
        {files.length ? <DraftAttachments files={files} disabled={busy || picking} onRemove={i => setFiles(old => old.filter((_, index) => index !== i))} /> : null}
        {attachmentMenu ? <View style={styles.attachmentMenu}>
          <Pressable accessibilityRole="button" accessibilityLabel="Attach photos or videos" accessibilityState={{ disabled: busy || picking }} disabled={busy || picking} onPress={() => pick(false)} style={({ pressed }) => [styles.attachmentChoice, pressed && pressedDim]}>
            <AppIcon name="plus" size={18} color={colors.ink} /><Text style={styles.attachmentText}>Photos & videos</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Attach documents or design files, up to 100 MB each" accessibilityState={{ disabled: busy || picking }} disabled={busy || picking} onPress={() => pick(true)} style={({ pressed }) => [styles.attachmentChoice, pressed && pressedDim]}>
            <AppIcon name="paperclip" size={18} color={colors.ink} /><Text style={styles.attachmentText}>Documents</Text>
          </Pressable>
        </View> : null}
        <View style={styles.composerToolbar}>
          <Pressable accessibilityRole="button" accessibilityLabel={attachmentMenu ? "Close attachment options" : "Add attachments"} accessibilityState={{ disabled: busy || picking, expanded: attachmentMenu }} aria-expanded={attachmentMenu} disabled={busy || picking} onPress={() => setAttachmentMenu(open => !open)} style={({ pressed }) => [styles.attachmentButton, attachmentMenu && styles.attachmentButtonSelected, pressed && pressedDim]}>
              <AppIcon name={attachmentMenu ? "close" : "plus"} size={21} color={colors.muted} />
          </Pressable>
          {chips ? <View style={styles.composerChips}>{chips}</View> : null}
          {selection.end > selection.start && !dictation.listening ? <Pressable testID="composer-copy" accessibilityRole="button" accessibilityLabel="Copy the highlighted text" onPress={copySelected} style={({ pressed }) => [styles.copySelected, pressed && pressedDim]}>
            <AppIcon name="copy" size={17} color={colors.blue} /><Text style={styles.copySelectedText}>{copiedSelected ? "Copied" : "Copy"}</Text>
          </Pressable> : null}
          <Text style={[styles.composerHint, holdHint && styles.composerHintEnd]} numberOfLines={1} accessibilityLiveRegion="polite">{dictation.listening ? (dictation.partial || "Listening…") : picking ? "Adding attachment…" : holdHint ? "Hold to queue" : ""}</Text>
          {dictation.available ? <Pressable testID="composer-dictate" accessibilityRole="button" accessibilityLabel={dictation.listening ? "Stop dictation" : "Dictate a message"} accessibilityState={{ disabled: busy, selected: dictation.listening }} aria-pressed={dictation.listening} disabled={busy} onPress={dictation.toggle} style={[styles.dictate, dictation.listening && styles.dictateOn]}>
            <AppIcon name={dictation.listening ? "stop" : "mic"} size={21} color={dictation.listening ? colors.onPrimary : colors.muted} />
          </Pressable> : null}
          <Pressable testID={canStop ? "composer-stop" : "composer-send"} accessibilityRole="button" accessibilityLabel={busy ? "Sending message" : canStop ? "Stop the agent" : "Send message"}
            accessibilityHint={canStop ? "Stops the reply in progress. What it wrote so far stays" : holdHint ? "Adds it to the reply in progress. Touch and hold to send it after that reply instead" : undefined}
            accessibilityState={{ disabled: off && !canStop, busy }} onPressIn={sendOnPressIn} onPressOut={sendOnPressOut} onPress={sendOnPress} onLongPress={holdToQueue ? sendOnLongPress : undefined} delayLongPress={400}
            accessibilityActions={holdHint ? [{ name: "longpress", label: "Send after the current reply" }] : undefined} onAccessibilityAction={event => { if (event.nativeEvent.actionName === "longpress" && ready()) void send("queue"); }}
            disabled={busy || picking} style={styles.sendTarget} /* SendBall shows it pressed */>
            {/* While a message is on its way the button stays filled with a white spinner on it; the stop square
                stays when a reply is already running (what it is again once this is sent). */}
            {({ pressed }) => <SendBall mark={canStop || (busy && !!onStop) ? "stop" : busy ? "busy" : "send"} off={off && !canStop && !busy} pressed={pressed && !busy} offFill={colors.subtle} offInk={colors.muted} />}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  avatar: { backgroundColor: colors.blueSoft, alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: typography.captionStrong.fontFamily, color: colors.blueDark, fontWeight: "600" },
  // An @name in the colored copy under the message box: its color and nothing that changes how wide it is. In a
  // heavier weight every name pushed the words after it two points along, away from the box's own text, so the
  // caret and the highlight of selected text were drawn short of the words they belong to.
  mention: { color: colors.blue },
  composerWrap: { backgroundColor: colors.background, paddingHorizontal: space.sm, paddingTop: space.xs },
  composerError: { ...typography.caption, color: colors.red, paddingHorizontal: space.xs, paddingBottom: space.xs },
  attachmentMenu: { flexDirection: "row", gap: space.xs, marginHorizontal: space.xs, paddingVertical: space.xxs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  attachmentChoice: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.sm, backgroundColor: colors.surface },
  attachmentButton: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center", borderRadius: radius.sm },
  attachmentButtonSelected: { backgroundColor: colors.surface },
  attachmentText: { ...typography.captionStrong, color: colors.ink },
  // The list of people or commands: over the conversation, lined up with the box, on the same raised surface as a menu.
  suggestionsAnchor: { position: "absolute", left: space.sm, right: space.sm, bottom: "100%", zIndex: 1 },
  suggestionsAnchorWide: { left: space.side + space.xxs, right: space.side + space.xxs, maxWidth: 480 },
  suggestionsCard: { backgroundColor: colors.background, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong, boxShadow: `0 10px 28px -6px ${colors.scrim}` },
  // Scrolling to its end does not carry on into the conversation under it.
  suggestions: { borderRadius: radius.md, ...(Platform.OS === "web" ? { overscrollBehavior: "contain" } as object : {}) },
  // Every row keeps room at its left edge for the bar that marks the option a key will pick, so marking one moves nothing.
  suggestion: { flexDirection: "row", alignItems: "center", minHeight: SUGGESTION_ROW_HEIGHT, paddingHorizontal: space.side, paddingVertical: space.xs, borderLeftWidth: 3, borderLeftColor: "transparent" },
  suggestionHovered: { backgroundColor: colors.surface },
  suggestionActive: { backgroundColor: colors.subtle, borderLeftColor: colors.primary },
  agentSuggestion: { backgroundColor: colors.blueSoft, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  agentSuggestionTag: { ...typography.captionStrong, color: colors.blueDark, backgroundColor: colors.background, paddingHorizontal: space.xs, paddingVertical: space.xxs, borderRadius: radius.sm, overflow: "hidden" },
  suggestionName: { ...typography.bodyStrong, color: colors.ink },
  dictate: { width: 44, height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", marginRight: space.xs },
  dictateOn: { backgroundColor: colors.danger },
  agentAvatar: { width: 30, height: 30, borderRadius: radius.pill, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  suggestionHandle: { ...typography.caption, color: colors.muted, marginTop: space.xxs },
  noSuggestions: { ...typography.caption, paddingHorizontal: space.side, paddingVertical: space.sm, color: colors.muted },
  composer: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.background, overflow: "hidden" },
  composerFocused: { borderColor: colors.blue },
  // Desktop: a soft floating card, closer to Slack and ChatGPT than a form field.
  composerWrapWide: { paddingHorizontal: space.side + space.xxs },
  composerWide: { borderColor: colors.line, borderRadius: radius.lg + 4, boxShadow: "0 1px 2px rgba(16,24,40,0.04), 0 4px 16px rgba(16,24,40,0.06)" },
  composerWideFocused: { borderColor: colors.borderStrong },
  composerToolbar: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.xxs, paddingBottom: space.xxs, minHeight: 48 },
  composerChips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xxs, flexShrink: 1, minWidth: 0 },
  copySelected: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.xs },
  copySelectedText: { ...typography.label, color: colors.blue, ...linkUnderline },
  composerHint: { ...typography.meta, color: colors.muted, flex: 1, minWidth: 0, paddingHorizontal: space.xs },
  // "Hold to queue" is about the Send button, so it sits against it.
  composerHintEnd: { textAlign: "right" },
  // In a browser the box grows with what is in it (up to maxHeight), so a message put there for you (a live preview's
  // asks, a forwarded quote) shows whole lines instead of one and a half.
  input: { ...typography.typed, minHeight: 44, maxHeight: 144, paddingHorizontal: space.sm, paddingTop: space.sm, paddingBottom: space.xs, color: colors.ink, backgroundColor: colors.background,
    // The box around it shows focus, so the browser draws no ring of its own (in dark mode its outer edge is a black line).
    ...(Platform.OS === "web" ? { fieldSizing: "content", outlineStyle: "none" } : {}) } as object,
  // The colored copy behind the box, and the box made see-through over it (caret stays visible).
  // The copy is positioned, so a browser draws it over a box that is not: the box is positioned too (inputOverlay)
  // and comes later, which puts it on top as it already is on a phone. The copy also lets clicks through, so a
  // click can never land on it instead of the box (#82).
  inputMirror: { position: "absolute", top: 0, left: 0, right: 0, color: colors.ink, backgroundColor: colors.background, overflow: "hidden", pointerEvents: "none" },
  // The composer's border already shows focus; the browser's own ring would draw a line inside it.
  // Not "transparent": on Android that is the integer 0, which React Native reads as "no color set",
  // so the real text drew in the default dark color over the blue copy (doubled, bolder text).
  // One step of alpha is invisible and not zero.
  // Positioned, so on the web the box is drawn over the copy: under it, the caret and the highlight of selected
  // text were hidden behind the copy's background as soon as the box held an @mention.
  inputOverlay: { position: "relative", color: "#00000001", backgroundColor: "transparent", ...(Platform.OS === "web" ? { caretColor: colors.ink, outlineStyle: "none" } as object : {}) },
  sendTarget: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
}));
