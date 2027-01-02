import { Radio } from "../../components/Radio";
import { PrototypeReviewSheet } from "../../components/PrototypeReviewSheet";
import { commentBy, commentCount, numberedComments, pageOf, pinsOn, waitingComments, type PinnedComment } from "../../lib/prototype-reviews";
import { ReviewComments } from "../../components/ReviewComments";
import { FlashList } from "@shopify/flash-list";
import { RECYCLING_CONVERSATION_LIST, listOrder } from "../../lib/conversation-list";
import { createElement, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, AppState, FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { randomUUID } from "expo-crypto";
import { ConversationKeyboardView } from "../../components/ConversationKeyboardView";
import { Avatar, Composer, when } from "../../components/Messaging";
import { ProjectSheet } from "../../components/ProjectSheet";
import { LivePreview } from "../../components/LivePreview";
import { LIVE_CHAT, LIVE_CHAT_BESIDE_FULL, type LiveSize } from "../../lib/live-preview";
import { canShowAppFrame } from "../../components/AppFrame";
import { SharePanel } from "../../components/SharePanel";
import { agentAnswers, mayWrite, mentionedPeople, openToOthers, peopleHere, whyReadOnly } from "../../lib/chat-members";
import { mentionParts, mentionText } from "../../lib/mentions";
import { Attachments, documentReader, PendingAttachments } from "../../components/Attachments";
import { uploadDocument, UploadError } from "../../lib/document-upload";
import { MediaGalleryProvider } from "../../components/MediaGallery";
import { mediaFromMessages } from "../../lib/media";
import { Button, IconButton } from "../../components/Button";
import { MessageText } from "../../components/MessageText";
import { plainText } from "../../lib/plain-text";
import { exportChat } from "../../lib/chat-export";
import { withoutContextSummaries } from "../../lib/context-summary";
import { TweetEmbed } from "../../components/TweetEmbed";
import { MediaEmbed } from "../../components/MediaEmbed";
import { mediaEmbeds } from "../../lib/media-embed";
import { tweetIds } from "../../lib/tweet-embed";
import { MessageConnectCard } from "../../components/ConnectionCard";
import { refusedByServer } from "../../lib/send-refusal";
import { activeAgentTurn, agentTurnLabel, canRetry, inOrder, joinsReply, liveAgentLine, queuedBelow, splitTurns, withRead, workByMessage, workedFor, stopsByMessage, type AgentStep, type AgentTurn } from "../../lib/agent-turns";
import { loadChats } from "../../lib/chats-store";
import { reuseEqual, sameEntries } from "../../lib/reuse-equal";
import { useStableCallback } from "../../lib/stable-callback";
import { AgentProgress, AgentWorked } from "../../components/AgentSteps";
import { bufferAgentReply } from "../../lib/agent-events";
import { messagePerson } from "../../lib/message-poster";
import { helpText, parseSlash } from "../../lib/slash-commands";
import { sendSlashFeedback } from "../../lib/slash-feedback";
import { PiiDeclined, withPiiConfirm } from "../../lib/pii-warning";
import { usePiiConfirm } from "../../components/PiiConfirm";
import { chatLoad, chatTurns, forgetChat, keepChat, keptChat, peekChatLoad, takeChatLoad } from "../../lib/chat-cache";
import { chatBeingMade, chatMade, chatStartedWith, takeFirstMessage } from "../../lib/new-chat";
import { getDraft, setDraft } from "../../lib/drafts";
import { accountId } from "../../lib/accounts-store";
import { newRequestId, offlineSends, type WaitingMessage } from "../../lib/offline-sends";
import { waitingFileId } from "../../lib/offline-files";
import { scopeOf, useWaitingForAgent, waitWithFiles } from "../../lib/use-offline-sends";
import { isUnreachable } from "../../lib/unreachable";
import { api, sendMessage, ServerError, uploadPost, type Account, type Chat, type LiveState, type Person, type Project, type Message, type PrototypeChanges, type Upload } from "../../lib/server";
import { useSession } from "../../lib/session";
import { anyTalk, useFeatures } from "../../lib/features";
import { useLiveActions } from "../../lib/live";
import { useProjects } from "../../lib/projects-store";
import { VIBE_CHOICE, canonical, choiceKey, lastChatKey, choiceName, liveChoice, liveProjects, needsNewChat, newChatOptions, pickable, remembered } from "../../lib/new-chat-choice";
import { getItem, setItem } from "../../lib/storage";
import { forwardTitle, parseForward, type ForwardCard } from "../../lib/forward";
import { AppIcon, type AppIconName } from "../../components/AppIcon";
import { SkeletonRows } from "../../components/Skeleton";
import { useStaleDim } from "../../components/StaleDim";
import { ForwardSheet, type ForwardTarget } from "../../components/ForwardSheet";
import * as Clipboard from "expo-clipboard";
import { headerTitleType, radius, space, typography, useTheme, createThemedStyles, linkUnderline, pressedDim } from "../../lib/theme";
import { useWideLayout } from "../../lib/layout";
import { SelectableText } from "../../components/SelectableText";

const rowKey = (row: { id: string }) => row.id;
/** When the newest stored message was sent. */
const newestAt = (rows: readonly Message[]) => Math.max(0, ...rows.filter(m => !/^draft_/.test(m.id) && typeof m.at === "number").map(m => m.at as number));

type Row = Message & { waitingForAgent?: boolean; offlineWaiting?: boolean; queuedTurn?: AgentTurn; agentWorking?: boolean; pending?: boolean; failed?: boolean; localId?: string; uploads?: Upload[]; forwardPreview?: ForwardCard | null };

export default function ChatScreen() {
  const { id, readOnly, mine } = useLocalSearchParams<{ id: string; readOnly?: string; mine?: string }>();
  const { account } = useSession();
  const styles = useStyles();
  const key = `${account?.serverUrl ?? ""}:${account?.token ?? ""}:${id}`;
  // Whose chat this is. The row that opened it says so (readOnly or mine), or the chat was open before.
  // Only a link that doesn't say (e.g. "Working on it in ..." from @agent) asks the server, and the chat's
  // messages are asked for in the same moment (lib/chat-cache.ts): one wait, not one after the other.
  const [answer, setAnswer] = useState<{ key: string; theirs: boolean } | null>(null);
  const remembered = useMemo(() => account && id ? keptChat(account, String(id))?.info : undefined, [account, id]);
  const theirs = readOnly === "1" ? true : mine === "1" ? false : remembered ? !!remembered.readOnly : answer?.key === key ? answer.theirs : null;
  useEffect(() => {
    if (theirs !== null || !account || !id) return;
    let live = true;
    chatLoad(account, String(id)).info.then(c => { if (live) setAnswer({ key, theirs: !!c.readOnly }); }).catch(() => { if (live) setAnswer({ key, theirs: false }); });
    return () => { live = false; };
  }, [account, id, key, theirs]);
  if (!account) return null;
  // Not known yet: the same placeholder the chat shows while its messages load.
  if (theirs === null) return <View style={styles.root}><SkeletonRows label="Loading messages" count={8} style={{ flex: 1 }} /></View>;
  // A different conversation or account starts with fresh draft and send state.
  return <ChatConversation key={key} account={account} theirs={theirs} />;
}

// Long titles get cut off in the header: tap the title to read all of it.
//
// Not on an iPhone or iPad. There the header is the system's, and a title we draw ourselves is not kept clear of
// the buttons beside it: a long title ran under the options button, so the two were drawn on top of each other.
// The system's own title is cut to the room there is, between the buttons, and the whole title is the first line
// of the chat's options instead.
function titleButton(open: boolean, setOpen: (next: boolean) => void, links = 0, project?: { id: string; name: string }) {
  if (Platform.OS === "ios") return undefined;
  const render = ({ children }: { children: string }) => <HeaderTitle title={children} project={project} open={open} links={links} onPress={() => setOpen(!open)} />;
  render.displayName = "ChatHeaderTitle";
  return render;
}

function HeaderTitle({ title, project, open, links, onPress }: { title: string; project?: { id: string; name: string }; open: boolean; links: number; onPress: () => void }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const wide = useWideLayout();
  const size = headerTitleType(wide);
  // Leave room for Back and the header links on a phone.
  const maxWidth = wide ? undefined : Math.max(120, width - 150 - links * 44);
  const name = <Pressable testID="chat-title" accessibilityRole="button" accessibilityLabel={title}
    accessibilityHint={open ? "Hides the full title" : "Shows the full title"} accessibilityState={{ expanded: open }} aria-expanded={open}
    onPress={onPress} style={({ pressed }) => [{ maxWidth, flexShrink: 1, minHeight: 44, justifyContent: "center" }, pressed && pressedDim]}>
    <Text numberOfLines={1} style={{ ...size, color: colors.ink }}>{title}</Text>
  </Pressable>;
  if (!wide || !project) return name;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexShrink: 1, minWidth: 0 }}>
    <Pressable testID="chat-project-link" accessibilityRole="link" accessibilityLabel={`${project.name}, project`} onPress={() => router.push({ pathname: "/project", params: { id: project.id } })} style={({ pressed }) => [{ minHeight: 44, justifyContent: "center" }, pressed && pressedDim]}>
      <Text style={{ ...typography.body, color: colors.muted }}>{project.name}</Text>
    </Pressable>
    <Text aria-hidden style={{ ...typography.body, color: colors.muted }}>/</Text>
    {name}
  </View>;
}

function FullTitle({ title, onClose }: { title: string; onClose: () => void }) {
  const styles = useStyles();
  return <View testID="full-title" style={styles.fullTitle}>
    <Text selectable accessibilityRole="header" style={styles.fullTitleText}>{title}</Text>
    <IconButton icon="close" label="Hide full title" edge="end" onPress={onClose} style={styles.barIcon} />
  </View>;
}

// The buttons at the end of the header: who is in the chat, and its options.
type HeaderLink = { label: string; /** Drawn in place of the icon or words, where the header is ours. */ draw?: ReactNode; icon?: AppIconName; testID: string; accessibilityLabel?: string; onPress: () => void };
// An icon in the app's set and the system's own symbol for it, for a header button on iOS. Without one the
// button was its label as text, so "•••" was three small dots of type rather than a button.
const HEADER_SYMBOL = { more: "ellipsis", addPerson: "person.badge.plus" } as const satisfies Partial<Record<AppIconName, string>>;
function chatHeader(links: HeaderLink[], tint: string) {
  return Platform.OS === "ios"
    ? { unstable_headerRightItems: () => links.map(link => ({ type: "button" as const, label: link.accessibilityLabel ?? link.label, accessibilityLabel: link.accessibilityLabel,
        ...(link.icon && link.icon in HEADER_SYMBOL ? { icon: { type: "sfSymbol" as const, name: HEADER_SYMBOL[link.icon as keyof typeof HEADER_SYMBOL] } } : {}), tintColor: tint, labelStyle: { fontFamily: typography.label.fontFamily, color: tint, fontSize: typography.label.fontSize, fontWeight: "600" as const }, hidesSharedBackground: true, onPress: link.onPress })) }
    : { headerRight: () => <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, paddingRight: Platform.OS === "web" ? space.xs : 0 }}>
        {links.map(link => <Pressable key={link.testID} testID={link.testID} accessibilityRole="button" accessibilityLabel={link.accessibilityLabel ?? link.label} onPress={link.onPress} style={({ pressed }) => [{ minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" }, pressed && pressedDim]}>
          {link.draw ?? (link.icon ? <AppIcon name={link.icon} size={20} color={tint} /> : <Text style={{ ...typography.label, color: tint }}>{link.label}</Text>)}
        </Pressable>)}
      </View> };
}

// Prototyping: the latest prototype opens in the in-app browser.
export function openPreview(url: string) {
  // A fresh query string each time skips cached copies of the last publish.
  const fresh = `${url}${url.includes("?") ? "&" : "?"}v=${Date.now()}`;
  if (Platform.OS === "web") { window.open(fresh, "_blank", "noopener"); return; }
  void WebBrowser.openBrowserAsync(fresh, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET, dismissButtonStyle: "done" }).catch(() => {});
}

// Wide windows (browser, Mac) show the preview beside the chat; phones open it full screen.
// Native builds shipped before react-native-webview existed lack the module, so fall back to the full-screen sheet.
let NativeWebView: any = null;
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the module is missing in older builds, so it cannot be a static import
if (Platform.OS !== "web") { try { NativeWebView = require("react-native-webview").WebView; } catch { NativeWebView = null; } }
export const canSplitPreview = Platform.OS === "web" || !!NativeWebView;

// Edit mode: the page gets a small editor (tap text to change it; color, size, spacing; undo; save). The page is
// sandboxed, so it hands its changes (words before and after, styles per element) to us and we save it through the signed-in API.
export const editUrl = (url: string, version: number, editing: boolean, reviewing = false) => `${url}${url.includes("?") ? "&" : "?"}v=${version}${editing ? "&edit=1" : reviewing ? "&review=1" : ""}`;

function PreviewPane({ url, version, stacked, onSave, onShare, comments = [] }: { /** Share this prototype with a business owner: only in a prototyping chat of your own. */ onShare?: () => void; /** What business owners said about this prototype, numbered (prototype-reviews.ts). */ comments?: PinnedComment[]; url: string; version: number; stacked: boolean; onSave?: (path: string, changes: PrototypeChanges) => Promise<{ missed?: string[] }> }) {
  const styles = useStyles();
  const [editing, setEditing] = useState(false);
  // Comments: the prototype shows a numbered pin where each was made; pressing one shows what was said.
  const [reviewing, setReviewing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = reviewing && !editing && comments.length > 0;
  const chosen = shown ? comments.find(c => c.id === picked) ?? null : null;
  // A state ref (not useRef): the frame is set once it mounts and read only in handlers.
  const [frame, setFrame] = useState<any>(null);
  const src = editUrl(url, version, editing, shown);
  const reply = useCallback((result: { ok: boolean; message?: string; missed?: string[] }) => {
    const msg = { servant: "prototype-saved", ...result };
    if (Platform.OS === "web") frame?.contentWindow?.postMessage(JSON.stringify(msg), "*");
    else frame?.injectJavaScript(`window.__servantSaved && window.__servantSaved(${JSON.stringify(msg)}); true;`);
  }, [frame]);
  const handle = useCallback((raw: unknown) => {
    let d: any = raw;
    try { d = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return; }
    if (d && d.servant === "prototype-review") {
      // The page in the frame says it is ready (draw its pins) or that a pin was pressed (show that comment).
      if (d.type === "pin" && typeof d.id === "string") setPicked(d.id);
      if (d.type === "ready") {
        const msg = JSON.stringify({ servant: "prototype-pins", pins: pinsOn(comments, pageOf(String(d.page || ""))) });
        if (Platform.OS === "web") frame?.contentWindow?.postMessage(msg, "*");
        else frame?.injectJavaScript(`window.postMessage(${JSON.stringify(msg)}, "*"); true;`);
      }
      return;
    }
    if (!d || d.servant !== "prototype-save" || !onSave) return;
    onSave(String(d.path || ""), { edits: Array.isArray(d.edits) ? d.edits : [], styles: Array.isArray(d.styles) ? d.styles : [] }).then((r) => reply({ ok: true, missed: r.missed }), (e) => reply({ ok: false, message: e instanceof ServerError ? e.message : "Couldn't save. Try again" }));
  }, [onSave, reply, comments, frame]);
  useEffect(() => {
    if (Platform.OS !== "web" || (!editing && !shown)) return;
    const listen = (e: MessageEvent) => { if (e.source && e.source === frame?.contentWindow) handle(e.data); };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [editing, shown, handle, frame]);
  return <View testID="preview-pane" style={[styles.previewPane, stacked && styles.previewPaneStacked]}>
    <View style={styles.previewBar}>
      <Text accessibilityRole="header" style={[styles.turnLabel, styles.turnCopy]}>{editing ? "Editing" : "Preview"}</Text>
      {comments.length && !editing ? <Pressable testID="preview-comments" accessibilityRole="button" accessibilityState={{ selected: shown }} aria-pressed={shown} accessibilityLabel={shown ? "Hide comments" : `Show ${commentCount(comments.length)} on the prototype`} onPress={() => { setReviewing(v => !v); setPicked(null); }} style={styles.previewBarLink}>
        <Text style={styles.headerLinkText}>{shown ? "Hide comments" : commentCount(comments.length)}</Text>
      </Pressable> : null}
      {/* Sharing sits with the prototype, not only under the chat's options: on a phone the prototype's own menu
          (the browser's, once it is opened full screen) is the first place people look, and it can't list this. */}
      {onShare && !editing ? <Pressable testID="preview-share-prototype" accessibilityRole="button" accessibilityLabel="Share with a business owner" onPress={onShare} style={({ pressed }) => [styles.previewBarLink, pressed && pressedDim]}>
        <Text style={styles.headerLinkText}>Share</Text>
      </Pressable> : null}
      {onSave ? <Pressable testID="edit-preview" accessibilityRole="button" accessibilityLabel={editing ? "Done editing" : "Edit the words and styles"} onPress={() => setEditing(e => !e)} style={({ pressed }) => [styles.previewBarLink, pressed && pressedDim]}>
        <Text style={styles.headerLinkText}>{editing ? "Done" : "Edit"}</Text>
      </Pressable> : null}
      <Pressable accessibilityRole="button" accessibilityLabel={Platform.OS === "web" ? "Open preview in a new tab" : "Open preview full screen"} onPress={() => openPreview(url)} style={({ pressed }) => [styles.previewBarLink, pressed && pressedDim]}>
        <Text style={styles.headerLinkText}>{Platform.OS === "web" ? "Open" : "Full screen"}</Text>
      </Pressable>
    </View>
    {chosen ? <View testID="preview-comment" accessibilityLiveRegion="polite" style={styles.previewComment}>
      <Text style={styles.turnLabel}>{`Comment ${chosen.n}`}</Text>
      <Text style={styles.previewCommentText}>{chosen.text}</Text>
      <Text style={styles.turnDetail}>{commentBy(chosen)}</Text>
    </View> : shown ? <Text style={[styles.turnDetail, styles.previewComment]}>Press a numbered pin to read the comment.</Text> : null}
    {Platform.OS !== "web" ? <NativeWebView ref={setFrame} key={src} source={{ uri: src }} style={{ flex: 1, backgroundColor: "#FFFFFF" }} startInLoadingState setSupportMultipleWindows={false} onMessage={(e: { nativeEvent: { data: string } }) => handle(e.nativeEvent.data)} />
    : createElement("iframe", { ref: setFrame, key: src, src, title: "Preview", style: { flex: 1, width: "100%", height: "100%", border: 0, backgroundColor: "#FFFFFF" }, sandbox: "allow-scripts allow-same-origin allow-forms allow-popups" })}
  </View>;
}

// A "PREVIEW: <url>" line in a reply: the preview pane shows it, so the line is hidden. Where there is
// no pane (no web view), it becomes a button that opens the page.
function ReplyText({ text, failed }: { text: string; failed?: boolean }) {
  const styles = useStyles();
  const match = text.match(/(?:^|\n)PREVIEW:\s*(https?:\/\/\S+)\s*$/);
  if (!match) return <MessageText inMenuBubble text={text} failed={failed} />;
  const body = text.slice(0, match.index).trimEnd();
  return <View>
    {body ? <MessageText inMenuBubble text={body} failed={failed} /> : null}
    {canSplitPreview ? null : <Button label="Open preview" compact onPress={() => openPreview(match[1]!)} style={styles.previewInline} />}
  </View>;
}

// Header "•••": the chat's name, project and files. Who is in it is behind the faces beside this (SharePanel.tsx).
function OptionsSheet({ id, title, onRename, projectId, onProject, onClose, onLeave, onReview }: { /** A prototyping chat of your own: share its prototype with a business owner. */ onReview?: () => void; /** Your own chat: its name and project are yours to change. */ onRename?: (title: string) => void; id: string; title: string; projectId: string | null; onProject: (projectId: string | null) => void; /** You were added to it. */ onLeave?: () => Promise<void>; onClose: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { account } = useSession();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  useEffect(() => { if (account) api.projects(account).then(r => setProjects(r.projects)).catch(() => setProjects([])); }, [account]);
  if (!account) return null;
  const move = async (next: string | null) => {
    setSaving(true); setError(null);
    try { await chatMade(account, id); await api.moveChat(account, id, next); onProject(next); setChoosing(false); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't move the chat"); }
    finally { setSaving(false); }
  };
  const rename = async () => {
    const next = (naming ?? "").replace(/\s+/g, " ").trim();
    if (!next || next === title) { setNaming(null); return; }
    setSaving(true); setError(null);
    try { await chatMade(account, id); onRename?.((await api.renameChat(account, id, next)).title); setNaming(null); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't rename the chat"); }
    finally { setSaving(false); }
  };
  const exportWord = async () => {
    setExporting(true); setError(null);
    try { await exportChat(account, id, title); }
    catch (e) { setError(e instanceof ServerError ? `Couldn't export the chat: ${e.message}` : `Couldn't export the chat${e instanceof Error && e.message ? `: ${e.message}` : ""}. Try again.`); }
    finally { setExporting(false); }
  };
  const current = projects?.find(f => f.id === projectId);
  const leave = async () => {
    setSaving(true); setError(null);
    try { await onLeave?.(); } catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't leave the chat. Try again."); setSaving(false); }
  };
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <Pressable accessibilityLabel="Close" style={({ pressed }) => [styles.menuOverlay, pressed && pressedDim]} onPress={onClose}>
      <Pressable testID="chat-options" accessibilityViewIsModal style={styles.menuCard} onPress={() => {}}>
        {/* The whole title: a header has room for the start of it only. */}
        {naming === null ? <Text testID="chat-options-title" selectable accessibilityRole="header" style={styles.optionsTitle}>{title}</Text>
          : <TextInput testID="chat-name-input" accessibilityLabel="Chat name" value={naming} onChangeText={setNaming} autoFocus selectTextOnFocus maxLength={80}
            returnKeyType="done" onSubmitEditing={() => void rename()} editable={!saving} placeholder="Name this chat" placeholderTextColor={colors.muted} style={styles.nameInput} />}
        {onRename ? naming === null
          ? <Pressable testID="rename-chat" accessibilityRole="button" disabled={saving} onPress={() => setNaming(title === "New chat" ? "" : title)} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}><Text style={styles.menuActionText}>Rename</Text></Pressable>
          : <View style={styles.nameActions}>
            <Button label="Cancel" kind="secondary" compact disabled={saving} onPress={() => setNaming(null)} />
            <Button label="Save" compact disabled={saving || !naming.trim()} onPress={() => void rename()} />
          </View> : null}
        {error ? <Text accessibilityRole="alert" style={styles.shareError}>{error}</Text> : null}
        {onRename && projects && (projects.length > 0 || projectId) ? <>
          <Pressable testID="chat-project" accessibilityRole="button" accessibilityState={{ expanded: choosing }} aria-expanded={choosing} disabled={saving} onPress={() => setChoosing(!choosing)} style={({ pressed }) => [styles.menuAction, styles.projectLine, pressed && pressedDim]}>
            <Text style={styles.menuActionText}>Project</Text>
            <Text style={styles.turnDetail}>{current?.name ?? "None"}</Text>
          </Pressable>
          {choosing ? <View accessibilityRole="radiogroup" accessibilityLabel="Project">
            {[{ id: null as string | null, name: "No project" }, ...projects].map(f => <Radio key={f.id ?? "none"} accessibilityState={{ checked: f.id === projectId, disabled: saving }} aria-checked={f.id === projectId} disabled={saving} onPress={() => void move(f.id)} style={styles.projectChoice}>
              <Text style={[styles.menuActionText, f.id === projectId && { fontWeight: "700" }]}>{f.name}</Text>
              {f.id === projectId ? <AppIcon name="check" size={16} color={colors.blue} /> : null}
            </Radio>)}
          </View> : null}
        </> : null}
        {onReview ? <Pressable testID="share-prototype" accessibilityRole="button" onPress={onReview} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}><Text style={styles.menuActionText}>Share with a business owner</Text></Pressable> : null}
        <Pressable testID="open-files" accessibilityRole="button" onPress={() => { onClose(); router.push({ pathname: "/files", params: { kind: "chat", id, title } }); }} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}><Text style={styles.menuActionText}>Files</Text></Pressable>
        <Pressable testID="export-chat" accessibilityRole="button" accessibilityHint="Saves the whole chat as a Word document you can send to someone" accessibilityState={{ busy: exporting, disabled: exporting }} disabled={exporting} onPress={() => void exportWord()} style={({ pressed }) => [styles.menuAction, styles.projectLine, pressed && pressedDim]}>
          <Text style={styles.menuActionText}>Export as Word document</Text>
          {exporting ? <ActivityIndicator size="small" color={colors.muted} /> : null}
        </Pressable>
        {onLeave ? <Button testID="leave-chat" kind="danger" label="Leave this chat" busy={saving} onPress={() => void leave()} style={styles.leave} /> : null}
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}><Text style={styles.menuActionText}>Done</Text></Pressable>
      </Pressable>
    </Pressable>
  </Modal>;
}

function ChatConversation({ account, theirs }: { account: Account; /** Someone else started it. */ theirs: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { id, title, author, compose, ask, forward, forwardAuthor, forwardWhere, forwardText, forwardFiles } = useLocalSearchParams<{ id: string; title?: string; author?: string; compose?: string; ask?: string; forward?: string; forwardAuthor?: string; forwardWhere?: string; forwardText?: string; forwardFiles?: string }>();
  const { setAccount } = useSession();
  const { refreshAgent } = useLiveActions();
  // What this chat showed the last time it was open (lib/chat-cache.ts): its messages, the "Worked for" lines
  // and its settings are on screen at once, and a fresh copy loads behind them. The reply in progress is
  // never taken from memory: it shows when the server says there is one.
  const [kept] = useState(() => keptChat(account, String(id)));
  // What the server last said about the chat: who started it, who is in it, who can open it.
  const [info, setInfo] = useState<Chat | null>(kept?.info ?? null);
  const me = account.user;
  // Several people write here. Only the person who started it changes its name, its project and who can open it.
  const readOnly = theirs || info?.readOnly === true;
  const canWrite = info ? mayWrite(info, me) : !theirs;
  const starter = useMemo(() => info?.author ?? (readOnly ? { name: author || "Someone" } : me), [info?.author, readOnly, author, me]);
  // The server says this person can't open it any more: nothing kept of it stays on screen.
  const [gone, setGone] = useState(false);
  const lost = useCallback(() => { forgetChat(account, String(id)); setGone(true); void loadChats(account).catch(() => {}); }, [account, id]);
  const lastTurns = useRef<AgentTurn[]>(kept?.turns ?? []);
  // Whether this chat has shown its messages: a refresh that fails then leaves them up instead of an error page.
  const hasShown = useRef(!!kept);
  // The kept copy shows at once, dimmed a little until the fresh one arrives (not a new, empty chat).
  const [stale, setStale] = useState(!!kept?.messages?.length);
  const staleDim = useStaleDim(stale);
  // A message brought here with "Ask the agent", until it's sent or removed.
  const [pendingForward, setPendingForward] = useState<string | null>(forward || null);
  const forwardFileCount = Number(forwardFiles) || 0;
  const [messages, setMessages] = useState<Row[] | null>(kept?.messages ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  // The server refused the message itself (a token typed into chat, too long): its reason stays until the next send,
  // where a failed connection's line clears once the conversation is in step again.
  const refused = useRef(false);
  const { ask: askPii, dialog: piiDialog } = usePiiConfirm();
  const renamed = useCallback((title: string) => { setHeading(title); setInfo(was => was && { ...was, title, titledBy: "user" }); }, []);
  const learn = useCallback((c: Chat) => {
    setInfo(was => reuseEqual(was, c));
    if (c.title && c.title !== "New chat") setHeading(h => h === "New chat" || c.titledBy ? c.title : h);
    setProjectId(c.projectId ?? null);
  }, []);
  // After a reply: the chat's name (the agent names it after a few messages, server/chat-title.mjs).
  const refreshInfo = useCallback(() => { api.chat(account, String(id)).then(learn).catch(() => {}); }, [account, id, learn]);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const uploaded = useRef(new Map<string, string>());
  const [turn, setTurn] = useState<AgentTurn | null>(null);
  // Messages sent while the agent works wait here, oldest first: on their way into the reply in progress
  // (steerRequested), or held until it finishes.
  const [waiting, setWaiting] = useState<AgentTurn[]>([]);
  // Finished replies by the message they wrote, for "Worked for 12 seconds" above each one.
  const [worked, setWorked] = useState<Map<string, AgentTurn>>(() => workByMessage(kept?.turns ?? []));
  // Who stopped a reply part way, said under what it had written.
  const [stops, setStops] = useState<Map<string, string>>(() => stopsByMessage(kept?.turns ?? []));
  // The reply seen being worked on here. Its summary eases in when it lands; older ones are simply there.
  const [watched, setWatched] = useState<string | null>(null);
  if (turn && turn.status !== "queued" && activeAgentTurn(turn) && watched !== turn.id) setWatched(turn.id);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // The answer to a command like /help: shown plainly, not as an error. Tap it to dismiss.
  const [commandNote, setCommandNote] = useState<string | null>(null);
  const [heading, setHeading] = useState(title && title !== "New chat" ? title : kept?.info?.title || "New chat");
  // The full agent takes any file, so a ZIP of a prototype can be hosted.
  const [showTitle, setShowTitle] = useState(false);
  const [forwarding, setForwarding] = useState<ForwardTarget | null>(null);
  const features = useFeatures();
  const [options, setOptions] = useState(false);
  const [sharing, setSharing] = useState(false);
  // The sheet for sharing this chat's prototype with a business owner (PrototypeReviewSheet).
  const [reviewing, setReviewing] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(kept?.info?.projectId ?? null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(kept?.info?.mode === "vibe" && kept.info.previewUrl ? kept.info.previewUrl : null);
  // What this chat is about, changeable until the first message is sent. Prototyping is set when a
  // chat is made, so switching to or from it starts a fresh chat in place of this empty one.
  const [vibe, setVibe] = useState(kept?.info?.mode === "vibe");
  // A live prototype (docs/live-prototyping.md): the project's app runs beside the chat while it is open, and is
  // gone once the work is merged or discarded. On a phone the app and the chat are two tabs of this screen.
  const [liveMode, setLiveMode] = useState<"open" | "merging" | "merged" | "discarded" | null>(kept?.info?.mode === "live" ? kept.info.live?.status ?? "open" : null);
  const [liveFull, setLiveFull] = useState(false);
  const onLiveSize = useCallback((size: LiveSize) => setLiveFull(size === "desktop"), []);
  const [liveTab, setLiveTab] = useState<"chat" | "preview">("chat");
  // The panel asks the server about the chat, so it waits until the server has made it (lib/new-chat.ts).
  const [made, setMade] = useState(() => !!account && !!id && !chatBeingMade(account, id));
  useEffect(() => { if (!account || !id || made) return; let live = true; chatMade(account, id).then(() => { if (live) setMade(true); }, () => {}); return () => { live = false; }; }, [account, id, made]);
  const projects = useProjects();
  const [choosing, setChoosing] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [aboutError, setAboutError] = useState<string | null>(null);
  const { width: winWidth } = useWindowDimensions();
  // Portrait phones stack the preview above the chat; folds, tablets, landscape and wide windows put it beside.
  const stacked = winWidth < 600;
  const wide = useWideLayout();
  // Links, pushes and the sidebar may open a chat without its title: read it from the server.
  useEffect(() => {
    if (!account || !id) return;
    let live = true;
    // Asked for together with the messages when the chat was opened; on its own after that.
    // A chat opened before the server made it (lib/new-chat.ts) asks once it exists.
    chatMade(account, id).then(() => peekChatLoad(account, id)?.info ?? api.chat(account, id)).then(c => {
      if (!live) return;
      learn(c);
      setPreviewUrl(c.mode === "vibe" && c.previewUrl ? c.previewUrl : null);
      setVibe(c.mode === "vibe");
      setLiveMode(c.mode === "live" ? c.live?.status ?? "open" : null);
    }).catch(() => {});
    return () => { live = false; };
  }, [account, id, learn]);
  // Other people change who is in it, its name and who may write: looked at again now and then, only where there are any.
  const withOthers = !!info && openToOthers(info);
  useEffect(() => {
    if (!withOthers || gone) return;
    const timer = setInterval(() => { if (AppState.currentState === "active") refreshInfo(); }, 15_000);
    return () => clearInterval(timer);
  }, [withOthers, gone, refreshInfo]);
  // Who can be named with @, and whether the agent answers the message in the box (lib/chat-members.ts).
  const [everyone, setEveryone] = useState<Person[]>([]);
  useEffect(() => {
    if (!withOthers && !sharing) return;
    let live = true;
    api.people(account).then(r => { if (live) setEveryone(r.people.filter(p => !p.agent)); }).catch(() => {});
    return () => { live = false; };
  }, [withOthers, sharing, account]);
  const project = projects?.list.find(p => p.id === projectId);
  const here = useMemo(() => info ? peopleHere(info, everyone, project, me.id) : [], [info, everyone, project, me.id]);
  const names = useMemo(() => new Set(withOthers ? [...here, me].map(p => mentionText(p.name).toLowerCase()) : []), [withOthers, here, me]);
  const quietKey = `agent-quiet:${me.id}:${id}`;
  const [quiet, setQuiet] = useState(false);
  useEffect(() => { let live = true; void getItem(quietKey).then(v => { if (live && v === "1") setQuiet(true); }).catch(() => {}); return () => { live = false; }; }, [quietKey]);
  const [typed, setTyped] = useState(() => getDraft(`account:${accountId(account)}:${me.id}:chat:${id}`));
  const [chosen, setChosen] = useState<boolean | null>(null);
  const answers = !withOthers || agentAnswers({ text: typed, people: here, off: quiet, chosen });
  // A message that names people is its own case, so the chip changes that one; otherwise it is how you write here.
  const flipAnswers = () => {
    if (mentionedPeople(typed, here).length || chosen !== null) { setChosen(!answers); return; }
    setQuiet(answers);
    void setItem(quietKey, answers ? "1" : "0").catch(() => {});
  };
  const list = useRef<FlatList<Row>>(null);
  const abort = useRef<AbortController | null>(null);
  const currentLoad = useRef<object | null>(null);
  const mounted = useRef(true);
  const lastTurnUpdate = useRef(0);
  // When the newest message was sent. One written to people only changes no turn, so this is what says it is there.
  const lastSaid = useRef(0);
  // Messages the agent has read mid-reply that this list already shows as part of the conversation.
  const readSteers = useRef(new Set<string>());
  // Messages this phone has just asked to add to the reply; the server may not have heard yet.
  const joining = useRef(new Set<string>());
  const refreshNow = useRef<(turnsOnly?: boolean, all?: boolean) => Promise<void>>(async () => {});
  // The reply the last look at the turns found running, to notice when it ends.
  const replying = useRef<string | null>(null);
  // Everything on screen has been seen: clear this conversation's unread count
  // whenever the visible replies change while the app is in front.
  const lastReadReply = useRef<string | null>(null);
  const newestReply = messages?.findLast(m => !m.pending && !m.localId && (m.role === "assistant" || messagePerson(m, starter).id !== me.id))?.id ?? null;
  useEffect(() => {
    if (!account || !id || !newestReply || newestReply === lastReadReply.current || AppState.currentState !== "active") return;
    lastReadReply.current = newestReply;
    // Someone who can only read it has read it by opening it.
    if (!canWrite) { void refreshAgent(); return; }
    api.readChat(account, id).then(() => refreshAgent(), () => { lastReadReply.current = null; });
  }, [account, id, newestReply, refreshAgent, canWrite]);
  const delivery = useRef<{ text: string; uploads: Upload[]; id: string; forward?: string | null } | null>(null);
  // Messages written while the server couldn't be reached (lib/offline-sends.ts). They go out by themselves; once one
  // is in, the conversation and its turns are read again so the reply shows here.
  const waitingOffline = useWaitingForAgent(account, String(id), useStableCallback(() => { void refreshNow.current(false, true); }));
  const waitOffline = async (text: string, requestId: string, attachments: readonly Upload[] = []): Promise<boolean> => {
    const chatId = String(id);
    const forwarding = pendingForward ? { id: pendingForward, author: forwardAuthor || "Someone", where: forwardWhere || "", text: forwardText || "", ...(forwardFileCount ? { files: forwardFileCount } : {}) } : undefined;
    // A chat started while offline is made first, with what it was started with (its project and kind).
    const started = chatBeingMade(account, chatId) ? chatStartedWith(account, chatId) ?? {} : undefined;
    const projectName = started?.projectId ? projects?.list.find(p => p.id === started.projectId)?.name : undefined;
    const waits = await waitWithFiles({ requestId, scope: scopeOf(account), conversationId: chatId, threadRoot: null, text, user: { id: account.user.id, name: account.user.name }, agent: { ...(started ? { newChat: started, ...(projectName ? { projectName } : {}) } : {}), ...(forwarding ? { forward: forwarding } : {}) } }, attachments);
    if (waits && forwarding) setPendingForward(null);
    return waits;
  };

  const load = useCallback(() => {
    if (!account || !id) return;
    const request = {};
    currentLoad.current = request;
    // The first load takes the requests started when the chat's row was pressed; a retry asks again.
    const first = takeChatLoad(account, id);
    return chatMade(account, id).then(() => Promise.all([first?.messages ?? api.messages(account, id), first?.turns ?? chatTurns(account, id)])).then(([history, turns]) => {
      if (request === currentLoad.current) {
        hasShown.current = true;
        setStale(false);
        lastTurns.current = turns;
        // Messages that were already on screen (from the last visit) and did not change are not drawn again.
        setMessages(shown => reuseEqual<Row[] | null>(shown, history));
        const split = splitTurns(turns);
        setTurn(split.current); setWaiting(split.waiting); setWorked(workByMessage(turns)); setStops(stopsByMessage(turns));
        readSteers.current = new Set(turns.filter(t => t.status === "steered").map(t => t.id));
        replying.current = turns.find(t => ['running', 'stopping'].includes(t.status))?.id ?? null;
        lastTurnUpdate.current = Math.max(0, ...turns.map(t => t.updatedAt));
        lastSaid.current = newestAt(history);
        setLoadError(null);
      }
    }).catch(e => {
      if (request !== currentLoad.current) return;
      // No fresh copy is coming (offline): what was kept is shown at full strength, to read.
      setStale(false);
      if (hasShown.current && e instanceof ServerError && e.status === 404) { lost(); return; }
      // Messages from the last visit stay up, with the reason above the message box; the regular look at the
      // turns catches up, and clears it, when the server answers.
      // A server that can't be reached is said once, in the red bar at the top, not again above the message box.
      // A chat started offline (listed on the Agent tab meanwhile) opens to its waiting messages, not an error page.
      if (isUnreachable(e) && offlineSends().agent(scopeOf(account), String(id)).length) { setMessages(shown => shown ?? []); return; }
      if (hasShown.current) { if (!isUnreachable(e)) setSendError(e instanceof ServerError ? e.message : "Check your connection and try again."); return; }
      setMessages([]);
      setLoadError(e instanceof ServerError ? e.message : "Check your connection and try again.");
    }).finally(() => {
      if (request === currentLoad.current) {
        setBusy(false);
        setStatus(null);
      }
    });
  }, [account, id, lost]);

  useEffect(() => {
    mounted.current = true;
    void load();
    let active = true;
    let refreshing = false;
    let again = false;
    let foregroundRefresh = false;
    // `turnsOnly` looks at the turns without reloading the conversation (right after sending, stopping or
    // answering, when the history may still be catching up).
    const refresh = async (foreground = false, turnsOnly = false) => {
      foregroundRefresh ||= foreground;
      if (!account || !id || AppState.currentState !== 'active' || chatBeingMade(account, id)) return;
      if (refreshing) { again = true; return; }
      refreshing = true;
      try {
        // The turns are looked at every few seconds. What did not change keeps its identity, so a look that
        // finds nothing new sets nothing and draws nothing.
        const now = await api.chatNow(account, id);
        const turns = reuseEqual(lastTurns.current, now.turns);
        if (!active) return;
        lastTurns.current = turns;
        const { current: latest, waiting: listed } = splitTurns(turns);
        const queued = listed.map(t => joining.current.has(t.id) ? { ...t, steerRequested: true } : t);
        const newest = Math.max(0, ...turns.map(t => t.updatedAt));
        // Messages the agent has read since the last look. They stop waiting and become part of the
        // conversation, so their rows are only let go once the conversation has them.
        const read = turns.filter(t => t.status === 'steered' && !readSteers.current.has(t.id));
        // The reply that was being worked on has ended. Its working line stays until the conversation has the
        // reply, so one takes the other's place in a single step instead of leaving a gap between them.
        const running = turns.find(t => ['running', 'stopping'].includes(t.status))?.id ?? null;
        const ended = !!replying.current && replying.current !== running;
        replying.current = running;
        const said = now.lastAt > lastSaid.current;
        const reload = !turnsOnly && (foregroundRefresh || said || newest !== lastTurnUpdate.current) && !abort.current;
        const showTurns = () => { setTurn(current => current && (!latest || current.updatedAt > latest.updatedAt) ? current : reuseEqual(current, latest)); setWorked(current => sameEntries(current, workByMessage(turns))); setStops(current => sameEntries(current, stopsByMessage(turns))); };
        const showWaiting = () => setWaiting(current => reuseEqual(current, queued));
        const together = read.length > 0 || (ended && reload);
        if (!together) { showTurns(); showWaiting(); }
        if (reload || read.length || (said && !turnsOnly)) {
          let history: Row[] | null = null;
          try { history = await api.messages(account, id); } catch { /* The visible history remains available; the next look catches up. */ }
          if (!active) return;
          if (together) showTurns();
          if (!history) { if (!read.length) showWaiting(); return; }
          lastSaid.current = Math.max(now.lastAt, newestAt(history));
          if (reload && !abort.current) {
            const fetched = history;
            setMessages(shown => reuseEqual<Row[] | null>(shown, fetched)); setStale(false); setLoadError(null); if (!refused.current) setSendError(null);
            lastTurnUpdate.current = newest;
            foregroundRefresh = false;
          } else {
            // This phone is following its own reply (or only looked at the turns): add what the agent has read, nothing else.
            const fetched = history;
            setMessages(shown => withRead(shown ?? [], fetched));
          }
          if (together) showWaiting();
          for (const t of read) readSteers.current.add(t.id);
        }
      } catch (e) { if (active && hasShown.current && e instanceof ServerError && e.status === 404) lost(); /* Otherwise the visible history remains; the next look catches up. */ }
      finally {
        refreshing = false;
        if (again && active) { again = false; void refresh(); }
      }
    };
    // `all` reads the conversation again even when no turn changed (a line the server wrote by itself).
    refreshNow.current = (turnsOnly, all) => refresh(!!all, turnsOnly);
    const timer = setInterval(() => { void refresh(); }, 2500);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        // The Mac owns the turn. A suspended phone stream is only a viewer.
        abort.current?.abort();
        abort.current = null;
        lastTurnUpdate.current = -1;
        setBusy(false);
        void refresh(true);
      }
    });
    return () => {
      active = false;
      mounted.current = false;
      currentLoad.current = null;
      abort.current?.abort();
      clearInterval(timer);
      subscription.remove();
    };
  }, [load, account, id, lost]);

  const media = useMemo(() => mediaFromMessages(messages ?? [], starter.name, "Agent"), [messages, starter.name]);
  // Backing out of a chat that never got a message deletes it (set below), so no empty "New chat" is left behind.
  const discardable = useRef(false);
  // An untouched new chat (nothing sent, nothing queued) is deleted when you back out of it.
  const untouched = messages !== null && messages.length === 0 && !loadError && !turn && waiting.length === 0 && waitingOffline.length === 0 && compose === "1";
  useEffect(() => { discardable.current = untouched; }, [untouched]);
  // Delete on leaving only. The account is read from a ref: depending on `account` itself re-ran this cleanup whenever
  // the account object was replaced (a rename, a deep-work change from another device), deleting a chat you were still in.
  const accountRef = useRef(account);
  useEffect(() => { accountRef.current = account; }, [account]);
  useEffect(() => () => { const a = accountRef.current; if (discardable.current && a) { forgetChat(a, String(id)); void chatMade(a, String(id)).then(() => api.deleteChat(a, String(id))).catch(() => {}); } }, [id]);
  const loaded = messages !== null && !loadError;
  useEffect(() => { if (id && loaded && account) setItem(lastChatKey(account.user.id), String(id)).catch(() => {}); }, [id, loaded, account]);
  // Keep what the server has confirmed for the next visit: never a message still on its way or a reply being written.
  useEffect(() => {
    if (messages === null || loadError || !hasShown.current || messages.some(row => row.localId || row.pending)) return;
    if (gone) return;
    keepChat(account, String(id), { info: info && { ...info, title: heading, ...(projectId ? { projectId } : {}) }, messages, turns: lastTurns.current });
  }, [account, id, messages, loadError, worked, heading, info, projectId, gone]);

  // A look at the turns alone. The conversation itself reloads on the regular refresh.
  const refreshTurns = () => refreshNow.current(true);

  // Documents go up in chunks before the message that names them. Finished
  // uploads are remembered, so retrying the same draft doesn't resend them.
  const uploadDocuments = async (attachments: Upload[], signal?: AbortSignal) => {
    // Sending in a chat that's still being made waits for it (and retries a start that failed).
    await chatMade(account, String(id));
    const out: Upload[] = [];
    for (const file of attachments) {
      if (!file.document) { out.push(file); continue; }
      const key = `${file.document.uri}:${file.document.size}`;
      let upload = uploaded.current.get(key);
      if (!upload) {
        setUploadProgress("Uploading…");
        upload = await uploadDocument({ chatId: String(id), name: file.name, size: file.document.size, read: documentReader(file.document), post: uploadPost(account, setAccount), signal,
          onProgress: fraction => setUploadProgress(`Uploading ${Math.floor(fraction * 100)}%`) });
        uploaded.current.set(key, upload);
      }
      out.push({ ...file, upload });
    }
    setUploadProgress(null);
    return out;
  };

  // Asks the server to fold a waiting message into the reply in progress. When it can't (the reply just ended,
  // this agent takes nothing mid-task), nothing is wrong: the message keeps its place and is sent after.
  const joinReply = async (target: AgentTurn, shown: boolean) => {
    const mark = (on: boolean) => setWaiting(w => w.map(t => t.id === target.id ? { ...t, steerRequested: on } : t));
    if (shown) joining.current.add(target.id);
    try {
      await api.steerAgent(account, String(id), target.id);
      if (mounted.current && !shown) mark(true);
    } catch {
      if (mounted.current && shown) mark(false);
    } finally { joining.current.delete(target.id); }
    // The agent takes it within a moment. Look again then, so it settles into the conversation promptly.
    void refreshTurns();
    setTimeout(() => { if (mounted.current) void refreshTurns(); }, 900);
  };

  // Sent while the agent is working. Text joins the reply in progress: the agent reads it at its next step.
  // Files, "/queue …" and a held Send wait instead (`later`) and are sent once that reply is done. Either way
  // the server takes it as a waiting message first. Its reply isn't followed here; the regular refresh shows it.
  const queue = async (body: string, attachments: Upload[], later: boolean) => {
    // Same draft retried after an uncertain send reuses its key: no duplicate.
    const previous = delivery.current;
    if (!previous || previous.text !== body || previous.uploads.length !== attachments.length || previous.forward !== pendingForward) {
      delivery.current = { text: body, uploads: attachments, id: randomUUID(), forward: pendingForward };
    }
    const forwarding = pendingForward ?? undefined;
    const requestId = delivery.current!.id;
    const controller = new AbortController();
    const join = !later && joinsReply(turn, body, attachments.length + (forwarding ? forwardFileCount : 0));
    // Shown as joining from the start when the server has said this reply takes messages. An older server
    // doesn't say, and a forward may carry files, so those wait for the answer.
    const sure = join && turn?.canSteer === true && !forwarding;
    const taken: { turn?: AgentTurn } = {};
    try {
      const ready = await uploadDocuments(attachments);
      await withPiiConfirm(askPii, confirmPii => sendMessage(account, String(id), body, e => {
        if (e.type === 'turn' && e.turn.status === 'queued' && !taken.turn) {
          taken.turn = e.turn;
          if (sure) joining.current.add(e.turn.id);
          setWaiting(w => w.some(t => t.id === e.turn.id) ? w : [...w, { ...e.turn, steerRequested: sure }]);
          controller.abort();
        }
      }, controller.signal, setAccount, ready, requestId, forwarding, confirmPii, mentionedPeople(body, here)));
    } catch (e) {
      setUploadProgress(null);
      if (e instanceof PiiDeclined) return false;
      if (!taken.turn) {
        refused.current = refusedByServer(e);
        setSendError(e instanceof ServerError || e instanceof UploadError ? e.message : "Couldn't send your message. Your draft is saved; try again.");
        return false;
      }
    }
    refused.current = false;
    setSendError(null);
    delivery.current = null;
    if (taken.turn && forwarding) setPendingForward(null);
    if (taken.turn && join) void joinReply(taken.turn, sure);
    else void refreshTurns();
    return !!taken.turn;
  };

  // Commands typed in an agent chat (/archive, /stop, /new …). Returns true when handled, null for ordinary text.
  const runCommand = async (text: string): Promise<boolean | null> => {
    const cmd = parseSlash(text, false, true, features);
    if (!cmd) return null;
    setActionError(null); setCommandNote(null);
    try {
      switch (cmd.name) {
        case "archive": await api.archiveChat(account, String(id)); router.replace("/agent"); return true;
        case "rename": {
          const name = cmd.args.replace(/\s+/g, " ").trim();
          if (!name) { setCommandNote("Type a name after /rename"); return true; }
          await chatMade(account, String(id)); renamed((await api.renameChat(account, String(id), name)).title); setCommandNote(null); return true;
        }
        case "stop":
          if (!turn?.canStop) { setCommandNote("The agent isn't replying right now"); return true; }
          await stop(); return true;
        case "new": router.push("/new-message"); return true;
        case "browse": router.push("/browse"); return true;
        case "people": router.push("/members"); return true;
        case "help": setCommandNote(helpText(false, true, features)); return true;
        case "feedback":
          if (!cmd.args) { router.push("/feedback"); return true; }
          setCommandNote(await sendSlashFeedback(account, cmd.args, "agent chat")); return true;
      }
    } catch (e) { setActionError(e instanceof Error ? e.message : `Couldn't run /${cmd.name}`); return false; }
    return null;
  };

  // The composer frees itself once the Mac accepts the message (or it fails
  // before that); the reply keeps streaming here without holding the box.
  // `how` is "queue" for a held Send or "/queue …": the message waits for the reply in progress to finish.
  const send = (text: string, attachments: Upload[] = [], how?: "queue") => new Promise<boolean>(resolve => {
    let settled = false;
    const settle = (value: boolean) => { if (!settled) { settled = true; resolve(value); } };
    // A typed command (/archive, /stop …) runs instead of being sent; anything else goes to the agent as before.
    // What follows "/queue" is always a message, even when it starts with a slash.
    const command = how !== "queue" && !attachments.length && text.trim().startsWith("/") ? runCommand(text.trim()) : Promise.resolve(null);
    void command.then(handled => handled !== null ? settle(handled) : deliver(text, attachments, () => settle(true), how === "queue").then(settle, () => settle(false)), () => settle(false));
  });

  // A message typed somewhere else to start this chat (the Log's message box) is sent once the chat is open, then
  // dropped from the address so coming back to the chat does not send it again.
  // What was written on the New chat page is sent the same way, with its files. If it can't be, its words are in this
  // chat's message box, which is drawn again to show them.
  const asked = useRef(false);
  const [boxes, setBoxes] = useState(0);
  useEffect(() => {
    if (asked.current || messages === null || loadError) return;
    const message = takeFirstMessage(String(id)) ?? (ask ? { text: ask, files: [] } : undefined);
    if (!message) return;
    asked.current = true;
    if (ask) router.setParams({ ask: undefined });
    void send(message.text, message.files).then(sent => {
      if (sent || !account || !mounted.current) return;
      setDraft(`account:${accountId(account)}:${account.user.id}:chat:${id}`, message.text);
      setBoxes(n => n + 1);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, messages === null, loadError]);

  const deliver = async (text: string, attachments: Upload[], onAccepted: () => void, later = false) => {
    const body = text.trim();
    if ((!body && !attachments.length && !pendingForward) || messages === null || loadError) return false;
    // Something written earlier is still waiting to go out: this one goes after it.
    if (waitingOffline.length && await waitOffline(body, newRequestId(), attachments)) { onAccepted(); return true; }
    if (busy || activeAgentTurn(turn)) return await queue(body, attachments, later);
    setBusy(true);
    setStatus(null);
    refused.current = false;
    setSendError(null);
    setActionError(null);
    // Retain the key after an uncertain delivery; an unchanged draft can be
    // retried without starting another Mac-owned turn.
    const previous = delivery.current;
    if (!previous || previous.text !== body || previous.uploads.length !== attachments.length || previous.forward !== pendingForward
      || previous.uploads.some((upload, i) => upload.name !== attachments[i]?.name || upload.data !== attachments[i]?.data)) {
      delivery.current = { text: body, uploads: attachments, id: randomUUID(), forward: pendingForward };
    }
    const forwarding = pendingForward ?? undefined;
    const forwardPreview: ForwardCard | null = forwarding ? { author: forwardAuthor || "Someone", where: forwardWhere || "", when: "", quote: forwardText || "" } : null;
    const requestId = delivery.current!.id;
    const stamp = Date.now();
    const mineKey = `u${stamp}`;
    const replyKey = `a${stamp}`;
    const mine: Row = { id: mineKey, localId: mineKey, role: "user", text: body, at: stamp, pending: true, uploads: attachments, forwardPreview, postedBy: me };
    const reply: Row = { id: replyKey, localId: replyKey, role: "assistant", text: "", pending: true, at: stamp };
    setMessages((m) => [...(m ?? []), mine, reply]);
    const controller = new AbortController();
    abort.current = controller;
    const isCurrent = () => abort.current === controller && !controller.signal.aborted;
    const update = (fn: (r: Row) => Row) => {
      if (isCurrent()) setMessages((m) => (m ?? []).map((r) => (r.localId === replyKey ? fn(r) : r)));
    };
    let failed = false;
    let accepted = false;
    let canonicalMineId: string | undefined;
    let canonicalReplyId: string | undefined;
    let responseSeen = false;
    const accept = () => {
      if (accepted) return;
      accepted = true;
      onAccepted();
      if (heading === "New chat") setHeading(body ? body.replace(/\s+/g, " ").slice(0, 60) : forwarding ? forwardTitle(forwardText || "") : (attachments[0]?.name || "New chat").replace(/\s+/g, " ").slice(0, 60));
      if (forwarding) setPendingForward(null);
      setMessages((m) => (m ?? []).map((r) => r.localId === mineKey ? { ...r, pending: false } : r));
    };
    try {
      const ready = await uploadDocuments(attachments, controller.signal);
      await withPiiConfirm(askPii, confirmPii => sendMessage(
        account,
        String(id),
        body,
        bufferAgentReply((e) => {
          if (!isCurrent()) return;
          if (e.type === 'turn') {
            setTurn(e.turn);
            if (e.turn.accepted) accept();
            // Up next (the agent is busy with something else): the server holds this message, so the box
            // frees now. Whatever is typed next joins the waiting messages and goes together.
            else if (e.turn.status === 'queued') onAccepted();
          } else if (e.type === "sent") {
            accept();
            canonicalMineId = e.message.id;
            setMessages((m) => (m ?? []).map((r) => r.localId === mineKey ? { ...e.message, postedBy: me, localId: mineKey } : r));
          } else if (e.type === "message") {
            accept();
            canonicalReplyId = e.id ?? canonicalReplyId;
            responseSeen ||= !!e.text || !!e.attachments?.length;
            update((r) => ({ ...r, id: e.id ?? r.id, at: e.at ?? r.at, text: e.text, attachments: e.attachments ?? r.attachments, ...(e.connect ? { connect: e.connect } : {}) }));
          }
          else if (e.type === "status") setStatus(e.text);
          else if (e.type === "error") {
            failed = true;
            // The message is in the chat: what went wrong is said on the line under it, beside Try again.
            if (!accepted) setSendError(e.message);
            update((r) => ({ ...r, pending: false, failed: true }));
          }
          else if (e.type === "done") { update((r) => ({ ...r, pending: false })); setTimeout(refreshInfo, 1500); }
        }),
        controller.signal,
        setAccount,
        ready,
        requestId,
        forwarding,
        confirmPii,
        mentionedPeople(body, here),
      ));
      if (!failed && isCurrent() && !accepted) {
        failed = true;
        setSendError("Couldn't confirm this message was sent. Your draft is saved; try again.");
      }
      if (!failed && isCurrent()) {
        // Replace temporary upload previews with authenticated media records.
        // A lagging history response must not erase the reply just received.
        try {
          const history = await api.messages(account, String(id));
          const userIndex = canonicalMineId ? history.findIndex(message => message.id === canonicalMineId) : messages.length;
          const hasUser = canonicalMineId ? userIndex >= 0 : history.length > messages.length;
          const hasReply = !responseSeen || (canonicalReplyId ? history.some(message => message.id === canonicalReplyId)
            : history.slice(userIndex + 1).some(message => message.role === "assistant"));
          if (isCurrent() && hasUser && hasReply) setMessages(shown => reuseEqual<Row[] | null>(shown, history));
        } catch { /* The completed reply remains visible if history refresh fails. */ }
      }
    } catch (e) {
      failed = true;
      setUploadProgress(null);
      refused.current = refusedByServer(e);
      // The server can't be reached and it didn't take the message: it waits on this device and goes out by itself.
      const waits = !accepted && isUnreachable(e) && await waitOffline(body, requestId, attachments);
      if (waits) { delivery.current = null; onAccepted(); }
      else if (isCurrent() && !(e instanceof PiiDeclined)) setSendError(e instanceof ServerError || e instanceof UploadError ? e.message : accepted ? "Your message was sent. Reconnecting to the reply saved on your Mac…" : "Couldn't confirm delivery. Your draft is saved; check the conversation before trying again.");
      update((r) => ({ ...r, pending: false, failed: !(e instanceof PiiDeclined) }));
    } finally {
      if (isCurrent()) {
        setMessages((m) => (m ?? []).filter((r) => {
          if (failed && !accepted && (r.localId === mineKey || r.localId === replyKey)) return false;
          return r.localId !== replyKey || !!r.text || !!r.attachments?.length;
        }).map((r) => r.localId === mineKey || r.localId === replyKey ? { ...r, pending: false } : r));
        setBusy(false);
        setStatus(null);
        abort.current = null;
        lastTurnUpdate.current = -1;
        void refreshTurns();
      }
    }
    // An accepted message stays sent even if Hermes cannot finish its reply.
    if (accepted) delivery.current = null;
    return accepted || !failed;
  };

  // Written to the people here: it is in the chat at once, and the agent, which may be working, doesn't answer it.
  const tell = async (body: string, attachments: Upload[]): Promise<boolean> => {
    if ((!body && !attachments.length) || messages === null || loadError) return false;
    refused.current = false;
    setSendError(null); setActionError(null);
    const previous = delivery.current;
    if (!previous || previous.text !== body || previous.uploads.length !== attachments.length || previous.forward !== null) delivery.current = { text: body, uploads: attachments, id: randomUUID(), forward: null };
    const requestId = delivery.current!.id, key = `u${Date.now()}`;
    const row: Row = { id: key, localId: key, role: "user", text: body, at: Date.now(), pending: true, uploads: attachments, postedBy: me };
    setMessages(m => [...(m ?? []), row]);
    try {
      const ready = await uploadDocuments(attachments);
      const message = await withPiiConfirm(askPii, confirmPii => api.tellChat(account, String(id), { text: body, attachments: ready, requestId, mentions: mentionedPeople(body, here) }, confirmPii));
      delivery.current = null;
      if (mounted.current) setMessages(m => (m ?? []).map(r => r.localId === key ? message : r).filter((r, i, all) => all.findIndex(x => x.id === r.id) === i));
      return true;
    } catch (e) {
      setUploadProgress(null);
      refused.current = refusedByServer(e);
      if (mounted.current) {
        setMessages(m => (m ?? []).filter(r => r.localId !== key));
        if (!(e instanceof PiiDeclined)) setSendError(e instanceof ServerError || e instanceof UploadError ? e.message : "Couldn't send your message. Your draft is saved; try again.");
      }
      return false;
    }
  };
  // What is sent from the box: to the agent, or to the people here. A command and "/queue" are always the agent's.
  const write = async (text: string, attachments: Upload[] = [], how?: "queue") => {
    const toPeople = withOthers && !pendingForward && how !== "queue" && !text.trim().startsWith("/") && !agentAnswers({ text, people: here, off: quiet, chosen });
    const sent = await (toPeople ? tell(text.trim(), attachments) : send(text, attachments, how));
    if (sent && mounted.current) { setChosen(null); setTyped(""); }
    return sent;
  };

  const unqueue = async (target: AgentTurn) => {
    setWaiting(w => w.filter(t => t.id !== target.id));
    try { await api.stopAgent(account, String(id), target.id); } catch { /* refresh restores it */ }
    void refreshTurns();
  };

  const retry = async () => {
    if (!turn || actionBusy) return;
    setActionBusy(true); setActionError(null); setSendError(null);
    try { await api.retryAgent(account, String(id), turn.id); await refreshTurns(); }
    catch (e) { if (mounted.current) setActionError(e instanceof Error ? e.message : "Couldn't ask again. Check your connection and try again."); }
    finally { if (mounted.current) setActionBusy(false); }
  };

  const stop = async () => {
    if (!turn?.canStop || actionBusy) return;
    setActionBusy(true); setActionError(null);
    try {
      await api.stopAgent(account, String(id), turn.id);
      await refreshTurns();
    } catch (e) { if (mounted.current) setActionError(e instanceof Error ? e.message : 'Could not stop the agent. Try again.'); }
    finally { if (mounted.current) setActionBusy(false); }
  };

  // A brand-new chat whose first message hasn't reached the agent yet (it's
  // busy elsewhere) has no history. Show that message as sent, not a blank
  // "What can I help with?", while it waits its turn.
  const unstarted = messages?.length === 0 && !loadError
    ? (turn && activeAgentTurn(turn) && !turn.accepted ? turn : waiting[0] ?? null) : null;
  const firstRow = useMemo<Row | null>(() => unstarted ? { id: `waiting_${unstarted.id}`, role: "user", text: unstarted.text || "Attachment", at: unstarted.createdAt, waitingForAgent: true, postedBy: unstarted.by ?? me } : null, [unstarted, me]);
  // The reply in progress lives in the conversation itself. This phone's own
  // stream already has a pending reply row; otherwise (reopened, other device)
  // show one from the turn.
  const streaming = !!messages?.some(m => m.role === "assistant" && m.pending);
  const workingTurnId = turn && !streaming && unstarted?.id !== turn.id && ['running', 'stopping'].includes(turn.status) ? turn.id : null;
  const workingRow = useMemo<Row | null>(() => workingTurnId ? { id: `working_${workingTurnId}`, role: "assistant", text: "", at: undefined as unknown as Message["at"], pending: true, agentWorking: true } : null, [workingTurnId]);
  // Messages sent meanwhile: the ones on their way into this reply sit just above it, as good as said; the
  // ones held for after it sit below.
  const sentMeanwhile = useMemo(() => queuedBelow(waiting, [unstarted, turn]), [waiting, unstarted, turn]);
  // A finished reply's steps, fetched when its summary is opened.
  // The preview is always shown once there is something to see (the agent has replied).
  const previewOpen = !!previewUrl && canSplitPreview && (messages ?? []).some(m => m.role === "assistant" && !m.pending);
  // What business owners said about this prototype: pins in the preview, and the ones still waiting above the
  // message box. Read when the chat has a prototype, again after the share sheet closes, and every so often while
  // the chat is open, since a comment can arrive at any time; a chat that isn't yours, or has no prototype on this
  // server, simply has none.
  const [reviewComments, setReviewComments] = useState<PinnedComment[]>([]);
  const [reviewRead, setReviewRead] = useState(0);
  useEffect(() => {
    if (!previewUrl || readOnly || reviewing) return;
    let live = true;
    const read = () => api.prototypeShares(account, String(id)).then(r => { if (live) setReviewComments(numberedComments(r.shares)); }, () => { if (live) setReviewComments([]); });
    void read();
    const timer = setInterval(() => { if (AppState.currentState === "active") void read(); }, 20_000);
    return () => { live = false; clearInterval(timer); };
  }, [previewUrl, readOnly, reviewing, account, id, reviewRead]);
  // The app beside the chat, while the live prototype is being worked on and this build can show a page in a frame.
  const livePane = (liveMode === "open" || liveMode === "merging") && made && canShowAppFrame;
  // What a Merge or Discard came to is written in the chat by the server, not by a reply: when the panel sees one
  // end (or a merge stop), the conversation is read again.
  const liveWas = useRef<string | null>(null);
  const liveChanged = (live: LiveState) => {
    const was = liveWas.current;
    liveWas.current = live.state;
    if (live.state === "merged" || live.state === "discarded") { setLiveMode(live.state); setLiveTab("chat"); }
    if ((was === "merging" && live.state !== "merging") || ((live.state === "merged" || live.state === "discarded") && was !== live.state)) void refreshNow.current(false, true);
  };
  const savePrototype = (path: string, changes: PrototypeChanges) => api.savePrototype(account, String(id), path, changes);
  const loadSteps = useStableCallback((turnId: string) => api.agentTurn(account, String(id), turnId).then(found => found?.steps ?? []));
  const faces = info ? [...(info.author ? [info.author] : []), ...(info.members ?? [])].filter(p => p.id !== me.id) : [];
  const openShare = { label: "Share", icon: "addPerson" as const, testID: "open-share", accessibilityLabel: faces.length ? `Share. ${faces.length === 1 ? faces[0]!.name : `${faces.length} other people`} in this chat` : "Share", onPress: () => setSharing(true),
    draw: <View style={[styles.sharePill, !wide && styles.sharePillPhone]}>
      {faces.length ? faces.slice(0, 3).map(p => <Avatar key={p.id} name={p.name} userId={p.id} size={22} />) : <AppIcon name="addPerson" size={18} color={colors.ink} />}
      {wide ? <Text style={styles.sharePillText}>Share</Text> : null}
    </View> };
  const headerLinks: HeaderLink[] = gone || !info ? [] : [
    openShare,
    { label: "•••", icon: "more", testID: "open-options", accessibilityLabel: "Chat options", onPress: () => setOptions(true) },
  ];
  // The rows are built once per change of the messages or the turns, and each row is given only what it shows:
  // the list draws the row that changed, not every message, when the agent takes a step or the turns are looked at.
  const data = useMemo(() => {
    const waitingRow = (t: AgentTurn): Row => ({ id: `queued_${t.id}`, role: "user", text: t.text || "Attachment", at: t.createdAt, queuedTurn: t, postedBy: t.by ?? me });
    const offlineRow = (m: WaitingMessage): Row => {
      const forward = m.agent?.forward;
      return { id: `offline_${m.requestId}`, role: "user", text: m.text, at: m.createdAt, offlineWaiting: true, postedBy: me,
        ...(m.files?.length ? { attachments: m.files.map((f, i) => ({ id: waitingFileId(m.requestId, i), ...f })) } : {}),
        ...(forward ? { forwardPreview: { author: forward.author, where: forward.where, when: "", quote: forward.text } } : {}) };
    };
    return inOrder<Row>([...withoutContextSummaries(messages ?? []), ...(firstRow ? [firstRow] : []), ...waitingOffline.map(offlineRow)], sentMeanwhile.filter(t => t.steerRequested).map(waitingRow), workingRow,
      sentMeanwhile.filter(t => !t.steerRequested).map(waitingRow), row => row.role === "assistant" && !!row.pending).reverse();
  }, [messages, firstRow, sentMeanwhile, workingRow, waitingOffline, me]);
  const onUnqueue = useStableCallback((target: AgentTurn) => { void unqueue(target); });
  const canForward = anyTalk(features) && (!readOnly || info?.shared === true);
  const activeTurn = turn && activeAgentTurn(turn) ? turn : null;
  // A reaction shows at once and is put back if the server says no.
  const onReact = useStableCallback((messageId: string, emoji: string, active: boolean) => {
    const apply = (reactions: Message["reactions"]) => setMessages(rows => rows?.map(r => r.id === messageId ? { ...r, reactions } : r) ?? rows);
    const before = messages?.find(r => r.id === messageId)?.reactions;
    apply(toggled(before, emoji, me.id, active));
    api.reactChatMessage(account, String(id), messageId, emoji, active).then(apply).catch(() => apply(before));
  });
  const renderItem = useCallback(({ item }: { item: Row }) => {
    const working = item.role !== "user" && item.pending;
    // The reply this phone just followed to its end has its turn at hand before the next look at the list.
    const work = item.role !== "user" && !working ? worked.get(item.id) ?? (turn?.messageId === item.id && workedFor(turn) ? turn : undefined) : undefined;
    return <ChatRow item={item} chatId={String(id)} me={me} starter={starter} names={names} wide={wide} canForward={canForward} work={work} stopped={stops.get(item.id)} settle={work?.id === watched}
      turn={working ? activeTurn : null} status={working && !item.agentWorking ? status : null} uploadProgress={item.uploads?.length && item.pending ? uploadProgress : null}
      onForward={setForwarding} onUnqueue={onUnqueue} loadSteps={loadSteps} onReact={canWrite ? onReact : undefined} />;
  }, [worked, stops, turn, watched, activeTurn, status, uploadProgress, id, me, starter, names, wide, canForward, onUnqueue, loadSteps, canWrite, onReact]);
  const chatEmpty = messages?.length === 0 && !firstRow && loadError ? (
    <View style={styles.empty}>
      <Text accessibilityRole="header" style={styles.emptyTitle}>Couldn't load this chat</Text>
      <Text accessibilityRole="alert" style={styles.emptyBody}>{loadError}</Text>
      <Button label="Try again" kind="secondary" onPress={() => { setMessages(null); setLoadError(null); void load(); }} style={styles.retry} />
    </View>
  ) : undefined;
  // With nothing typed, the Send button stops the reply. It is the only Stop on the screen besides /stop.
  const stoppable = !!turn?.canStop && activeAgentTurn(turn) && turn.status !== "stopping" && !actionBusy;
  const about = vibe ? VIBE_CHOICE : liveMode && projectId ? liveChoice(projectId) : projectId;
  const aboutName = choiceName(projects, about);
  // Nothing sent yet: the choice sits right above the message box, and goes once the first message is on its way.
  const fresh = messages !== null && messages.length === 0 && !loadError && !firstRow && !turn && waiting.length === 0;
  const showAbout = fresh && !!projects && !projects.vibeCoder;
  const pickAbout = async (choice: string | null) => {
    setChoosing(false);
    const next = canonical(projects, choice);
    if (next === about || switching) return;
    setSwitching(true);
    setAboutError(null);
    // The next chat from the Agent tab starts about this choice.
    const remember = () => setItem(choiceKey(account.user.id), remembered(next)).catch(() => {});
    try {
      await chatMade(account, String(id));
      if (needsNewChat(about, next)) {
        const chat = await api.newChat(account, newChatOptions(next));
        void api.deleteChat(account, String(id)).catch(() => {});
        void remember();
        router.replace({ pathname: "/chat/[id]", params: { id: chat.id, title: chat.title, compose: "1" } });
        return;
      }
      await api.moveChat(account, String(id), next);
      setProjectId(next);
      void remember();
    } catch (e) {
      setAboutError(e instanceof ServerError ? e.message : "Couldn't change that. Try again.");
    } finally {
      setSwitching(false);
    }
  };

  if (gone) return <View style={styles.root}>
    <Stack.Screen options={{ title: "Chat", headerTitle: undefined, headerRight: undefined }} />
    <View style={styles.empty}>
      <Text accessibilityRole="header" style={styles.emptyTitle}>{readOnly ? "You're no longer in this chat" : "This chat was deleted"}</Text>
      <Button label="Back to chats" kind="secondary" onPress={() => router.replace("/agent")} style={styles.retry} />
    </View>
  </View>;
  return (
    <MediaGalleryProvider key={id} scope={{ kind: "chat", id }} items={media}>
    {piiDialog}
    <View style={styles.root}>
      <Stack.Screen options={{ title: heading, headerTitle: titleButton(showTitle, setShowTitle, headerLinks.length, project), ...chatHeader(headerLinks, colors.ink) }} />
      {showTitle ? <FullTitle title={heading} onClose={() => setShowTitle(false)} /> : null}
      {options ? <OptionsSheet id={String(id)} title={heading} onRename={readOnly ? undefined : renamed} projectId={projectId} onProject={next => { setProjectId(next); refreshInfo(); }} onClose={() => setOptions(false)}
        onLeave={readOnly && info?.members?.some(m => m.id === me.id) ? async () => { await api.leaveChat(account, String(id)); forgetChat(account, String(id)); void refreshAgent(); void loadChats(account).catch(() => {}); router.replace("/agent"); } : undefined}
        onReview={previewUrl && !readOnly ? () => { setOptions(false); setReviewing(true); } : undefined} /> : null}
      {sharing && info ? <SharePanel account={account} chat={{ ...info, title: heading, ...(projectId ? { projectId } : {}) }} people={everyone} project={project} onChange={learn} onClose={() => setSharing(false)} /> : null}
      {reviewing ? <PrototypeReviewSheet account={account} chatId={String(id)} title={heading} onClose={() => setReviewing(false)} /> : null}
      {choosing && projects ? <ProjectSheet visible projects={pickable(projects)} vibe={projects.vibe !== false} vibeLinks={projects.vibeLinks} live={liveProjects(projects)} selected={about} title="This chat is about" onPick={project => { void pickAbout(project); }} onClose={() => setChoosing(false)} /> : null}
      {/* A live prototype on a phone: the app and the chat are two tabs, each with the whole screen. */}
      {livePane && stacked ? <View accessibilityRole="tablist" style={styles.liveTabs}>
        {(["chat", "preview"] as const).map(key => <Pressable key={key} testID={`live-tab-${key}`} accessibilityRole="tab" accessibilityState={{ selected: liveTab === key }} aria-selected={liveTab === key}
          onPress={() => setLiveTab(key)} style={({ pressed }) => [styles.liveTab, liveTab === key && styles.liveTabOn, pressed && pressedDim]}>
          <Text style={[styles.liveTabText, liveTab === key && styles.liveTabTextOn]}>{key === "chat" ? "Chat" : "Preview"}</Text>
        </Pressable>)}
      </View> : null}
      <View style={[styles.split, stacked && previewOpen && styles.splitStacked]}>
      <View style={[styles.chatColumn, stacked && previewOpen && styles.chatColumnStacked, livePane && !stacked && (liveFull ? styles.chatBesideFull : styles.chatBesideLive), livePane && stacked && liveTab === "preview" && styles.liveHidden]}>
      <ConversationKeyboardView>
        <View style={[styles.talk, wide && styles.column]}>
        {messages === null ? (
          <SkeletonRows label="Loading messages" count={8} style={{ flex: 1 }} />
        ) : (
          RECYCLING_CONVERSATION_LIST ? (
            // In a browser and the Mac app the rows are in reading order on the page, so a drag selects the text
            // between where it starts and where it ends, the way it does on any web page.
            <FlashList
              style={staleDim ?? undefined}
              data={listOrder(data, true) as Row[]}
              keyExtractor={rowKey}
              initialScrollIndex={data.length ? data.length - 1 : undefined}
              maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2, animateAutoScrollToBottom: false }}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.list}
              ListHeaderComponent={chatEmpty}
              renderItem={renderItem}
            />
          ) : (
          <FlatList
            ref={list}
            style={staleDim}
            inverted
            data={data}
            keyExtractor={rowKey}
            // Same as a person's chat: a tap that lands on the list while the keyboard is up goes to what it
            // touched, so the first tap never only closes the keyboard.
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.list}
            ListFooterComponent={chatEmpty}
            renderItem={renderItem}
          />
          )
        )}
        </View>
        <View style={wide && styles.column}>
        {forwarding ? <ForwardSheet target={forwarding} onClose={() => setForwarding(null)} /> : null}
        {sendError ? <Text accessibilityRole="alert" style={styles.sendError}>{sendError}</Text> : null}
        {turn && ['cancelled', 'interrupted', 'failed'].includes(turn.status) && !(stops.has(`draft_${turn.id}`) && messages?.some(m => m.id === `draft_${turn.id}`)) ? <View style={styles.turnStatus}><Text accessibilityLiveRegion="polite" style={[styles.turnLabel, styles.turnCopy]}>{agentTurnLabel(turn)}</Text>{canWrite && canRetry(turn) && !waiting.length && !busy ? <Button compact kind="secondary" label="Try again" accessibilityLabel="Ask the agent again" busy={actionBusy} onPress={() => void retry()} /> : null}</View> : null}
        {actionError ? <Text accessibilityRole="alert" style={styles.sendError}>{actionError}</Text> : null}
        {commandNote ? <Text accessibilityLiveRegion="polite" selectable style={styles.commandNote} onPress={() => setCommandNote(null)}>{commandNote}</Text> : null}
        {pendingForward && messages !== null && !loadError ? <View testID="forward-draft" style={styles.forwardDraft}>
          <View style={styles.forwardDraftCopy}>
            <ForwardBlock card={{ author: forwardAuthor || "Someone", where: forwardWhere || "", when: "", quote: forwardText || "" }} files={forwardFileCount} lines={3} />
          </View>
          <IconButton icon="close" label="Don't forward this message" onPress={() => setPendingForward(null)} />
        </View> : null}
        {showAbout ? <View style={styles.aboutRow}>
          <View style={styles.pills}>
          <Pressable testID="chat-about" accessibilityRole="button" accessibilityLabel={`About: ${aboutName}`} accessibilityHint="Change what this chat is about: a project or prototyping"
            accessibilityState={{ busy: switching, expanded: choosing }} aria-expanded={choosing} disabled={switching} onPress={() => setChoosing(true)}
            style={({ pressed }) => [styles.aboutTarget, pressed && { opacity: 0.7 }]}>
            <View style={styles.about}>
              <Text style={styles.aboutLabel}>About</Text>
              <Text style={styles.aboutValue}>{aboutName}</Text>
              {switching ? <ActivityIndicator size="small" color={colors.blueDark} /> : <AppIcon name="chevronDown" size={16} color={colors.blueDark} />}
            </View>
          </Pressable>
          </View>
          {aboutError ? <Text accessibilityRole="alert" style={styles.aboutError}>{aboutError}</Text> : null}
        </View> : null}
        {/* Reviewers' comments nobody has handed to Agent yet. Handing one over makes it a message in this chat. */}
        {!readOnly && messages !== null ? <ReviewComments account={account} chatId={String(id)} comments={waitingComments(reviewComments)}
          onAsked={() => { setReviewRead(n => n + 1); void refreshTurns(); setTimeout(() => { if (mounted.current) void refreshTurns(); }, 900); }} /> : null}
        {messages !== null && !loadError ? <>{canWrite ? <Composer key={boxes} projectId={projectId} draftKey={`chat:${id}`} autoFocus={compose === "1"} commands={{ channel: false, agent: true }} placeholder={pendingForward ? "Message (optional)" : !withOthers ? "Message the agent" : answers ? "Ask the agent, or @ someone" : "Message people here"} onSend={write} allowFileAttachments={false} allowDocuments canSendEmpty={!!pendingForward}
          members={here} me={me.id} mentionAgent={withOthers} onTyping={withOthers ? setTyped : undefined} chips={withOthers && !pendingForward ? <AnswersChip on={answers} onPress={flipAnswers} /> : undefined}
          holdToQueue={answers && (busy || activeAgentTurn(turn))} onStop={stoppable ? () => { void stop(); } : undefined} />
          : info ? <Text testID="read-only" style={styles.readOnlyNote}>{whyReadOnly(info, me)}</Text> : null}</> : null}
        </View>
      </ConversationKeyboardView>
      </View>
      {previewOpen && previewUrl && canSplitPreview ? <PreviewPane url={previewUrl} version={0} stacked={stacked} onSave={readOnly ? undefined : savePrototype} onShare={readOnly ? undefined : () => setReviewing(true)} comments={reviewComments} /> : null}
      {livePane ? <LivePreview account={account} chatId={String(id)} stacked={stacked} readOnly={!canWrite} hidden={stacked && liveTab === "chat"}
        onAsk={text => { void send(text); }} onState={liveChanged} onSize={onLiveSize} /> : null}
      </View>
    </View>
    </MediaGalleryProvider>
  );
}

// Whether the agent answers what you send here: a 32-point pill inside a 44-point control, in the message box.
function AnswersChip({ on, onPress }: { on: boolean; onPress: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <Pressable testID="agent-answers" accessibilityRole="button" accessibilityLabel={on ? "Agent answers" : "People only"} accessibilityHint={on ? "Press to write to the people here only" : "Press to have the agent answer"} aria-pressed={on} onPress={onPress} style={({ pressed }) => [styles.aboutTarget, pressed && pressedDim]}>
    <View style={[styles.answers, on && styles.answersOn]}>
      <AppIcon name={on ? "sparkles" : "people"} size={16} color={on ? colors.blueDark : colors.ink} />
      <Text style={[styles.answersText, on && styles.answersTextOn]}>{on ? "Agent answers" : "People only"}</Text>
    </View>
  </Pressable>;
}

// One message in an agent chat. Memoized, and given only what it shows, so a step of the reply in progress,
// a look at the turns or a keystroke draws the row being written again and no other.
type ChatRowProps = {
  item: Row; chatId: string; me: { id: string; name: string }; canForward: boolean; wide: boolean;
  /** Who started the chat: a message that names no one else is theirs. */
  starter: { id?: string; name: string };
  /** Names drawn in blue when a message says them (lower case, with the @). */
  names: Set<string>;
  /** The finished reply's "Worked for" line, eased in when it was watched being written. */
  work?: AgentTurn; settle: boolean;
  /** "Stopped by Jo Park", where someone stopped this reply. */
  stopped?: string;
  /** Only for the row being written: the reply in progress and the stream's status. */
  turn: AgentTurn | null; status: string | null;
  /** Only for a message whose files are still going up. */
  uploadProgress: string | null;
  onForward: (target: ForwardTarget) => void; onUnqueue: (turn: AgentTurn) => void; loadSteps: (turnId: string) => Promise<AgentStep[]>;
  /** Left out where the person can only read the chat. */
  onReact?: (messageId: string, emoji: string, active: boolean) => void;
};

/** The reactions after one person adds or takes back one emoji, grouped the way the server groups them. */
function toggled(reactions: Message["reactions"], emoji: string, userId: string, active: boolean): NonNullable<Message["reactions"]> {
  const list = (reactions ?? []).map(r => r.emoji !== emoji ? r : { ...r, userIds: active ? [...new Set([...r.userIds, userId])] : r.userIds.filter(u => u !== userId) });
  if (active && !list.some(r => r.emoji === emoji)) list.push({ emoji, userIds: [userId] });
  return list.filter(r => r.userIds.length > 0);
}
const ChatRow = memo(function ChatRow({ item, chatId, me, starter, names, wide, canForward, work, stopped, settle, turn, status, uploadProgress, onForward, onUnqueue, loadSteps, onReact }: ChatRowProps) {
  const styles = useStyles();
  const mine = item.role === "user";
  const working = !mine && item.pending;
  const queued = item.queuedTurn;
  const timestamp = typeof item.at === "number" ? item.at : item.at ? new Date(item.at).getTime() : NaN;
  // Several people write in a shared chat: each message shows its own writer.
  const person = mine ? messagePerson(item, starter) : { id: undefined, name: "Agent" };
  const byOther = mine && person.id !== me.id;
  // Only a stored message takes a reaction, not one still being written or sent.
  const react = onReact && /^msg_/.test(item.id) && !item.pending && !item.failed && !queued ? (emoji: string, active: boolean) => onReact(item.id, emoji, active) : undefined;
  return <MessageActions item={item} author={person.name} canForward={!queued && !item.pending && !item.failed && !item.offlineWaiting && canForward} onForward={onForward} chatId={chatId}
    label={mine ? `${byOther ? `${person.name}'s` : "Your"} message${queued ? (queued.steerRequested ? ", being added to the current reply" : ", waiting for the current reply") : item.offlineWaiting ? ", waiting to send" : item.pending ? ", not yet received" : ""}` : "Agent response"} style={[styles.message, wide && styles.messageWide, item.failed && styles.failed, item.pending && mine && styles.unconfirmed, queued && styles.queuedMessage]}>
    <Avatar name={person.name} agent={!mine} userId={person.id} size={34} />
    <View style={styles.messageCopy}>
      <View style={styles.messageMeta}>
        <Text style={styles.author}>{person.name}</Text>
        {working && turn?.by ? <Text style={styles.time}>answering {turn.by.name.split(" ")[0]}</Text> : Number.isFinite(timestamp) ? <Text style={styles.time}>{when(timestamp)}</Text> : null}
      </View>
      {work ? <AgentWorked turn={work} load={loadSteps} settle={settle} /> : null}
      {mine && !working ? (item.text || item.forwardPreview ? <View style={styles.said}><ForwardedText item={item} names={names} /></View> : null) : !working && item.text ? <ReplyText text={item.text} failed={item.failed} /> : null}
      {!working && !item.failed ? tweetIds(item.text || "").map(id => <TweetEmbed key={id} id={id} />) : null}
      {!working && !item.failed ? mediaEmbeds(item.text || "").map(embed => <MediaEmbed key={embed.key} embed={embed} />) : null}
      {!working && item.attachments?.length ? <Attachments files={item.attachments} /> : null}
      {/* The agent asked for a tool's token: a form that keeps it out of the chat (docs/connections.md). */}
      {!working && !mine ? item.connect?.map(part => <MessageConnectCard key={part.requestId} part={part} />) : null}
      {item.uploads?.length ? <PendingAttachments files={item.uploads} progress={uploadProgress} /> : null}
      {working ? <AgentProgress line={liveAgentLine(turn, status)} turn={turn} /> : null}
      {queued ? <View style={styles.waitingRow}>
        <Text accessibilityLiveRegion="polite" aria-live="polite" style={styles.queuedDetail}>{queued.steerRequested ? "Adding this to the current reply…" : "Waits for the agent to finish"}</Text>
        {!queued.steerRequested && !queued.by ? <Pressable testID="take-back" accessibilityRole="button" accessibilityLabel="Take back this message" onPress={() => onUnqueue(queued)} style={({ pressed }) => [styles.takeBack, pressed && pressedDim]}><Text style={styles.takeBackText}>Take back</Text></Pressable> : null}
      </View> : null}
      {item.reactions?.length ? <View style={styles.reactions}>
        {item.reactions.map(r => {
          const selected = r.userIds.includes(me.id);
          return <Pressable key={r.emoji} testID={`reaction-${r.emoji}`} accessibilityRole="button" accessibilityLabel={`${r.emoji}, ${r.userIds.length} ${r.userIds.length === 1 ? "reaction" : "reactions"}${selected ? ", including you. Remove reaction" : ". Add reaction"}`}
            accessibilityState={{ selected, disabled: !react }} aria-pressed={selected} disabled={!react} onPress={() => react?.(r.emoji, !selected)} style={styles.reaction}>
            <View style={[styles.reactionPill, selected && styles.selectedReaction]}><Text style={styles.reactionText}>{r.emoji} {r.userIds.length}</Text></View>
          </Pressable>;
        })}
      </View> : null}
      {item.interrupted ? <Text style={styles.typing}>{stopped ?? "Cut off before it finished"}</Text> : null}
      {item.waitingForAgent ? <Text accessibilityLiveRegion="polite" style={styles.typing}>Sends when the agent is free</Text> : null}
      {item.offlineWaiting ? <Text accessibilityLiveRegion="polite" style={styles.typing}>Waiting to send</Text> : null}
    </View>
  </MessageActions>;
});

// Touch and hold a message (or ••• on the web) to copy it or forward it to a channel or DM.
function MessageActions({ item, author, chatId, canForward, onForward, label, style, children }: { item: Row; author: string; chatId: string; canForward: boolean; onForward: (t: ForwardTarget) => void; label: string; style: object; children: ReactNode }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const text = (item.role === "user" ? parseForward(item.text)?.rest ?? item.text : item.text) || "";
  const forwardable = canForward && /^msg_/.test(item.id) && (!!item.text || !!item.attachments?.length);
  const available = forwardable || !!text;
  const show = () => { if (available) { setCopied(null); setSelecting(false); setOpen(true); } };
  const forward = () => { setOpen(false); onForward({ chatId, messageId: item.id, author, text: text.replace(/\n?PREVIEW:\s*https?:\/\/\S+\s*$/, ""), files: item.attachments?.length ?? 0 }); };
  const plain = text ? plainText(text, { chat: item.role === "user" }) : "";
  const copy = async (what = text) => {
    try { setCopied(await Clipboard.setStringAsync(what) ? "Copied" : "Couldn't copy"); } catch { setCopied("Couldn't copy"); }
  };
  return <>
    <Pressable onLongPress={show} delayLongPress={400} accessible={false} style={({ pressed }) => [style, pressed && pressedDim]}>
      <View accessible accessibilityLabel={label} accessibilityHint={available ? forwardable ? "Touch and hold to copy or forward" : "Touch and hold to copy" : undefined}
        accessibilityActions={available ? [{ name: "activate", label: forwardable ? "Copy or forward" : "Copy" }] : undefined} onAccessibilityAction={show} style={styles.actionsRow}>
        {children}
      </View>
      {available && Platform.OS === "web" ? <Pressable testID={`message-actions-${item.id}`} accessibilityRole="button" accessibilityLabel={`Actions for ${author}'s message`} onPress={show} style={({ pressed }) => [styles.more, pressed && pressedDim]}><Text style={styles.moreText}>•••</Text></Pressable> : null}
    </Pressable>
    {open ? <Modal transparent animationType="fade" visible onRequestClose={() => setOpen(false)}>
      <View style={styles.menuOverlay}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Dismiss message actions" onPress={() => setOpen(false)} />
        <View accessibilityViewIsModal style={styles.menuCard}>
          <Text style={styles.menuAuthor}>{author}</Text>
          {selecting ? <ScrollView style={styles.selectScroll}>
            <SelectableText testID="message-selectable-text" style={styles.selectableText}>{text}</SelectableText>
          </ScrollView> : <>
            {forwardable ? <Pressable testID="message-forward" accessibilityRole="button" onPress={forward} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}><Text style={styles.menuActionText}>Forward</Text></Pressable> : null}
            {text ? <Pressable testID="message-copy" accessibilityRole="button" onPress={() => { void copy(); }} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}><Text style={styles.menuActionText}>Copy</Text></Pressable> : null}
            {text && plain !== text ? <Pressable testID="message-copy-plain" accessibilityRole="button" accessibilityHint="Copies the words without bold, headings or other formatting marks" onPress={() => { void copy(plain); }} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}><Text style={styles.menuActionText}>Copy as plain text</Text></Pressable> : null}
            {copied ? <Text accessibilityRole="alert" style={styles.menuStatus}>{copied}</Text> : null}
          </>}
          {text && Platform.OS !== "web" ? <Pressable testID="message-select-text" accessibilityRole="button" onPress={() => setSelecting(!selecting)} style={({ pressed }) => [styles.menuAction, pressed && pressedDim]}>
            <Text style={styles.menuActionText}>{selecting ? "Back to message actions" : "Select text"}</Text>
          </Pressable> : null}
        </View>
      </View>
    </Modal> : null}
  </>;
}

// Your message, with a forwarded channel/DM message shown as a card.
function ForwardedText({ item, names }: { item: Row; names: Set<string> }) {
  const styles = useStyles();
  const words = (text: string) => names.size && text.includes("@") ? mentionParts(text, names).map((part, i) => part.mention ? <Text key={i} style={styles.mention}>{part.text}</Text> : part.text) : text;
  const parsed = item.forwardPreview ? { forward: item.forwardPreview, rest: item.text } : parseForward(item.text);
  if (!parsed) return item.text ? <Text selectable={Platform.OS === "web"} style={[styles.text, item.failed && styles.failedText]}>{words(item.text)}</Text> : null;
  return <>
    <ForwardBlock card={parsed.forward} />
    {parsed.rest ? <Text selectable={Platform.OS === "web"} style={[styles.text, item.failed && styles.failedText]}>{words(parsed.rest)}</Text> : null}
  </>;
}

function ForwardBlock({ card, files = 0, lines }: { card: ForwardCard; files?: number; lines?: number }) {
  const styles = useStyles();
  const where = [card.where, card.when].filter(Boolean).join(" · ");
  return <View accessible accessibilityLabel={`Forwarded message from ${card.author}${where ? `, ${where}` : ""}. ${card.quote || "No text"}`} style={styles.forward}>
    <Text style={styles.forwardLabel}>Forwarded from {card.author}{where ? <Text style={styles.forwardWhere}> · {where}</Text> : null}</Text>
    {card.quote ? <Text selectable={!lines && Platform.OS === "web"} numberOfLines={lines} style={styles.forwardQuote}>{card.quote}</Text> : null}
    {files ? <Text style={styles.forwardWhere}>{files === 1 ? "1 attachment" : `${files} attachments`}</Text> : null}
  </View>;
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  actionsRow: { flex: 1, flexDirection: "row", gap: 10 },
  more: { position: "absolute", right: space.xs, top: 0, minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
  moreText: { ...typography.label, color: colors.muted },
  menuOverlay: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: space.side, backgroundColor: colors.scrim },
  menuCard: { width: "100%", maxWidth: 420, backgroundColor: colors.background, borderRadius: radius.lg, padding: space.side },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: space.xxs, marginTop: space.xxs },
  reaction: { minHeight: 44, minWidth: 44, justifyContent: "center" },
  reactionPill: { minHeight: 28, minWidth: 42, paddingHorizontal: space.xs, alignItems: "center", justifyContent: "center", borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  selectedReaction: { backgroundColor: colors.blueSoft, borderColor: colors.blue },
  reactionText: { ...typography.label, color: colors.ink },
  menuAuthor: { ...typography.bodyStrong, color: colors.ink, marginBottom: space.xs },
  menuAction: { minHeight: 48, paddingVertical: space.sm, justifyContent: "center", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  menuActionText: { ...typography.body, color: colors.blue },
  menuStatus: { ...typography.caption, color: colors.muted, marginTop: space.xs },
  selectScroll: { maxHeight: 360, marginTop: space.xs },
  selectableText: { ...typography.body, color: colors.ink, marginBottom: space.md },
  forward: { borderLeftWidth: 3, borderLeftColor: colors.blue, paddingLeft: space.sm, paddingVertical: 2, marginTop: 2, marginBottom: space.xxs, gap: 2 },
  forwardLabel: { ...typography.captionStrong, color: colors.ink },
  forwardWhere: { ...typography.meta, fontWeight: "400", color: colors.muted },
  forwardQuote: { ...typography.body, color: colors.ink },
  forwardDraft: { flexDirection: "row", alignItems: "flex-start", gap: space.xs, paddingLeft: space.side, paddingRight: space.xs, paddingTop: space.sm, paddingBottom: space.xxs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.background },
  forwardDraftCopy: { flex: 1, minWidth: 0 },
  turnStatus: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingLeft: space.side, paddingRight: space.xs, paddingVertical: space.xs, backgroundColor: colors.surface },
  queue: { backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  queued: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingLeft: space.side, paddingRight: space.xs, paddingVertical: space.xs },
  queuedText: { ...typography.body, color: colors.ink },
  // A 44-point icon button in a bar of text: it overhangs the bar's padding so the bar keeps its height.
  barIcon: { marginVertical: -space.xs },
  // Under a waiting message: what will happen to it, and a small close to take it back.
  waitingRow: { flexDirection: 'row', alignItems: 'center', gap: space.xxs, minHeight: 28 },
  queuedMessage: { opacity: 0.85 },
  queuedDetail: { ...typography.meta, color: colors.muted, flexShrink: 1, minWidth: 0 },
  turnCopy: { flex: 1 }, turnLabel: { ...typography.captionStrong, color: colors.ink }, turnDetail: { ...typography.meta, color: colors.muted },
  list: { paddingVertical: space.sm },
  talk: { flex: 1 },
  // A wide window's conversation is a column to read, not a line across the screen.
  column: { width: "100%", maxWidth: 768, alignSelf: "center" },
  messageWide: { paddingHorizontal: space.side + space.xxs },
  // What a person wrote, apart from what the agent did.
  said: { alignSelf: "flex-start", maxWidth: "100%", marginTop: space.xxs, paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: radius.md, backgroundColor: colors.surface },
  mention: { ...typography.bodyStrong, color: colors.blueDark, backgroundColor: colors.blueSoft },
  takeBack: { minHeight: 44, justifyContent: "center", marginVertical: -space.xs },
  takeBackText: { ...typography.meta, color: colors.blue, ...linkUnderline },
  readOnlyNote: { ...typography.caption, color: colors.muted, textAlign: "center", padding: space.md },
  sharePill: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line },
  sharePillPhone: { borderWidth: 0, paddingHorizontal: space.xxs },
  sharePillText: { ...typography.label, color: colors.ink },
  answers: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line },
  answersOn: { backgroundColor: colors.blueSoft, borderColor: colors.blueSoft },
  answersText: { ...typography.captionStrong, color: colors.ink },
  answersTextOn: { color: colors.blueDark },
  leave: { marginVertical: space.sm },
  fullTitle: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.side, paddingVertical: space.sm, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  optionsTitle: { ...typography.bodyStrong, color: colors.ink, paddingBottom: space.sm },
  nameInput: { ...controls.input, marginBottom: space.sm },
  nameActions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm, paddingBottom: space.sm },
  fullTitleText: { ...typography.bodyStrong, flex: 1, minWidth: 0, color: colors.ink },
  previewInline: { alignSelf: "flex-start", marginTop: space.xs },
  projectLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  projectChoice: { minHeight: 44, paddingLeft: space.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  liveTabs: { flexDirection: "row", backgroundColor: colors.background, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  liveTab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderBottomWidth: 2, borderBottomColor: "transparent" },
  liveTabOn: { borderBottomColor: colors.blue },
  liveTabText: { ...typography.captionStrong, color: colors.muted },
  liveTabTextOn: { color: colors.ink },
  // Beside a live preview (LivePreview.tsx): the chat has the rest of the window, and keeps its own width when the app is shown at full width.
  chatBesideLive: { flexBasis: LIVE_CHAT },
  chatBesideFull: { flexGrow: 0, flexBasis: LIVE_CHAT_BESIDE_FULL },
  liveHidden: { display: "none" },
  split: { flex: 1, flexDirection: "row" },
  splitStacked: { flexDirection: "column-reverse" },
  // Phone: the page gets most of the height; the chat keeps room for the last replies and the composer.
  chatColumnStacked: { flex: 1 },
  previewPaneStacked: { flex: 2, minWidth: 0, borderLeftWidth: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  chatColumn: { flex: 1, minWidth: 0 },
  previewPane: { flex: 1, minWidth: 320, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line, backgroundColor: colors.surface },
  previewBar: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingLeft: space.side, paddingRight: space.side + space.xxs, minHeight: 44, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  // Text sits on the bar's right padding, in line with the header and message menus; the tap target stays 44.
  previewBarLink: { minHeight: 44, minWidth: 44, alignItems: "flex-end", justifyContent: "center" },
  previewComment: { paddingHorizontal: space.md, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.background },
  previewCommentText: { ...typography.body, color: colors.ink },
  headerLinkText: { ...typography.label, color: colors.blue, ...linkUnderline },
  shareError: { ...typography.meta, color: colors.red, marginTop: space.xxs },
  message: { flexDirection: "row", paddingHorizontal: space.side, paddingVertical: space.sm, gap: 10 },
  messageCopy: { flex: 1, minWidth: 0 },
  messageMeta: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: space.xs, marginBottom: 1 },
  author: { ...typography.bodyStrong, color: colors.ink },
  time: { ...typography.meta, color: colors.muted },
  failed: { backgroundColor: colors.redSoft },
  // Sent but not yet received by the server; full opacity once it's accepted.
  unconfirmed: { opacity: 0.9 },
  text: { ...typography.body, color: colors.ink },
  failedText: { color: colors.red },
  commandNote: { ...typography.caption, color: colors.ink, backgroundColor: colors.surface, paddingHorizontal: space.side, paddingVertical: space.xs },
  sendError: { ...typography.caption, color: colors.red, backgroundColor: colors.redSoft, paddingHorizontal: space.side, paddingVertical: space.xs },
  typing: { ...typography.body, color: colors.muted, fontStyle: "italic" },
  empty: { alignItems: "center", marginTop: space.xxl, paddingHorizontal: space.side, paddingBottom: space.lg },
  emptyTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  emptyBody: { ...typography.body, marginTop: space.xs, color: colors.muted, textAlign: "center", maxWidth: 360 },
  retry: { marginTop: space.lg },
  // "About: <choice>" above the message box of a chat with nothing sent yet.
  // The pill is 32 points; the control around it is 44, which is also the row's height.
  aboutRow: { paddingHorizontal: space.side },
  pills: { flexDirection: "row", flexWrap: "wrap", columnGap: space.xs },
  aboutTarget: { alignSelf: "flex-start", maxWidth: "100%", minHeight: 44, justifyContent: "center" },
  about: { maxWidth: "100%", minHeight: 32, flexDirection: "row", alignItems: "center", gap: space.xs, paddingLeft: space.sm, paddingRight: space.xs, borderRadius: radius.pill, backgroundColor: colors.blueSoft },
  aboutLabel: { ...typography.caption, color: colors.muted },
  aboutValue: { ...typography.captionStrong, color: colors.blueDark, flexShrink: 1, minWidth: 0 },
  aboutError: { ...typography.caption, color: colors.red, paddingBottom: space.xs },
}));
