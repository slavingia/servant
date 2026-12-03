import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Animated, AppState, Linking, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Haptics from "expo-haptics";
import { boardColumns, columnAt, shortDue, withMove, type BoardColumn, type BoardIssue, type IssueBoardData } from "../lib/issue-board";
import { api, ServerError, type Account, type Project } from "../lib/server";
import { radius, space, typography, useTheme, createThemedStyles } from "../lib/theme";
import { Button } from "./Button";
import { ServeLoader } from "./ServeLoader";

const COLUMN_WIDTH = 288;
const EDGE = 48;

const buzz = (strong = false) => {
  if (Platform.OS === "web") return;
  void (strong ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium) : Haptics.selectionAsync()).catch(() => {});
};

type Drag = { issue: BoardIssue; from: number; over: number | null; dx: number; dy: number; w: number };

// The project's issues as a board (docs/projects.md): one Markdown file each in the repo's issues/ folder, in a
// column for "No release" and one per release that hasn't shipped. Tap a card to open its file on GitHub. People who
// can change the project hold a card and drag it to another column, which rewrites the file's milestone field on
// GitHub; screen readers get "Move to …" actions instead.
export function IssueBoard({ account, project }: { account: Account; project: Project }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [data, setData] = useState<IssueBoardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  // One release (milestone) only, by its column key; null is all of them.
  const [release, setRelease] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const columns = useMemo(() => data ? boardColumns(data.issues, project.releases, filter) : [], [data, project.releases, filter]);

  const load = useCallback(async () => {
    try { setData(await api.projectIssues(account, project.id)); setError(null); }
    catch (e) { setError(e instanceof ServerError ? e.message : "Couldn't load issues. Check your connection, then try again."); }
  }, [account, project.id]);
  // Re-read every few seconds while open, like the rest of the project page; never mid-drag or mid-save.
  const busy = useRef(false);
  useEffect(() => { busy.current = !!drag || saving !== null; }, [drag, saving]);
  useFocusEffect(useCallback(() => {
    void load();
    const timer = setInterval(() => { if (AppState.currentState === "active" && !busy.current) void load(); }, 15000);
    return () => clearInterval(timer);
  }, [load]));

  const move = async (issue: BoardIssue, milestone: string) => {
    if (issue.milestone === milestone || !data) return;
    const before = data;
    setData(withMove(data, issue.number, milestone));
    setSaving(issue.number);
    setError(null);
    try {
      const updated = await api.moveIssue(account, project.id, issue.number, milestone);
      setData(current => current && { ...current, issues: current.issues.map(i => i.number === updated.number ? updated : i) });
    } catch (e) {
      setData(before);
      setError(e instanceof ServerError ? e.message : `Couldn't move #${issue.number}. Check your connection, then try again.`);
    } finally { setSaving(null); }
  };

  // Dragging: where each column sits in the scrolled row, where the board sits on screen, how far the row is scrolled.
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const root = useRef<ComponentRef<typeof View>>(null);
  const columnRects = useRef<{ x: number; width: number }[]>([]);
  const origin = useRef({ x: 0, y: 0, width: 0 });
  const scrollX = useRef(0);
  const contentWidth = useRef(0);
  const finger = useRef({ x: 0, y: 0 });
  const [pos] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));
  // The pan responder is made once, so it reaches the latest columns and move through this ref, not its closure.
  const live = useRef<{ drag: Drag | null; columns: BoardColumn[]; move: typeof move }>({ drag: null, columns, move });
  useEffect(() => { live.current.columns = columns; live.current.move = move; });
  // The finger has moved since the card lifted (the board's pan took over); lifting it without moving puts the card back.
  const panning = useRef(false);
  const update = (next: Drag | null) => { live.current.drag = next; setDrag(next); };
  const overColumn = () => columnAt(finger.current.x - origin.current.x + scrollX.current, columnRects.current);
  const place = () => {
    const d = live.current.drag;
    if (!d) return;
    pos.setValue({ x: finger.current.x - origin.current.x - d.dx, y: finger.current.y - origin.current.y - d.dy });
    const over = overColumn();
    if (over !== d.over) { if (over !== null) buzz(); update({ ...d, over }); }
  };
  const lift = (issue: BoardIssue, from: number, e: { nativeEvent: { pageX: number; pageY: number; locationX: number; locationY: number } }) => {
    if (!project.canWrite || saving !== null) return;
    const { pageX, pageY, locationX, locationY } = e.nativeEvent;
    finger.current = { x: pageX, y: pageY };
    root.current?.measureInWindow((x, y, width) => {
      origin.current = { x, y, width };
      update({ issue, from, over: from, dx: locationX, dy: locationY, w: COLUMN_WIDTH - space.sm * 2 });
      place();
    });
    buzz(true);
  };
  // The card's press ended: unless the board's pan has taken over the touch, nothing was dragged.
  const letGo = () => setTimeout(() => { if (live.current.drag && !panning.current) update(null); }, 0);
  const drop = () => {
    const d = live.current.drag;
    update(null);
    const to = d && d.over !== null && d.over !== d.from ? live.current.columns[d.over] : undefined;
    if (d && to) void live.current.move(d.issue, to.milestone);
  };
  // Near either edge of the board, the row scrolls on its own so a card can reach a column off screen.
  useEffect(() => {
    if (!drag) return;
    const timer = setInterval(() => {
      const left = finger.current.x - origin.current.x;
      const step = left < EDGE ? -12 : left > origin.current.width - EDGE ? 12 : 0;
      if (!step) return;
      const max = Math.max(0, contentWidth.current - origin.current.width);
      const next = Math.max(0, Math.min(max, scrollX.current + step));
      if (next === scrollX.current) return;
      scrollX.current = next;
      scroller.current?.scrollTo({ x: next, animated: false });
      place();
    }, 16);
    return () => clearInterval(timer);
    // place reads refs only; restarting the timer on each render would stutter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!drag]);
  // Made once so a drag survives re-renders; it reads the newest state from refs inside touch handlers.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: () => !!live.current.drag,
    onMoveShouldSetPanResponder: () => !!live.current.drag,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { panning.current = true; },
    onPanResponderMove: (_, g) => { finger.current = { x: g.moveX, y: g.moveY }; place(); },
    onPanResponderRelease: () => { panning.current = false; drop(); },
    onPanResponderTerminate: () => { panning.current = false; update(null); },
  }));

  if (!project.repo) return <Text style={styles.empty}>This project has no GitHub repo yet. Ask Agent to add one to see its issues here.</Text>;
  if (!data) return error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : <ServeLoader style={{ marginTop: space.xxl }} />;

  // A release picked: only its column, and nothing to drag to (screen readers still get "Move to …" for every release).
  const picked = release ? columns.find(c => c.key === release) : undefined;
  const shown = picked ? [picked] : columns;
  const counted = picked ? picked.issues : data.issues;
  const issueCount = counted.length;
  const blocked = counted.filter(i => i.blocker).length;
  return (
    <View ref={root} style={[styles.root, drag && styles.dragging]} {...pan.panHandlers}>
      <View style={styles.bar}>
        <TextInput accessibilityLabel="Find an issue" placeholder="Find an issue" placeholderTextColor={colors.muted} value={filter} onChangeText={setFilter}
          autoCapitalize="none" autoCorrect={false} style={styles.search} />
        <Button label="Open on GitHub" kind="link" compact icon="external" accessibilityLabel={`Open ${data.repo} issues folder on GitHub`}
          onPress={() => void Linking.openURL(`https://github.com/${data.repo}/tree/${encodeURIComponent(data.branch)}/${data.folder}`)} />
      </View>
      {columns.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel="Release" style={styles.releaseRow} contentContainerStyle={styles.releases}>
        {[{ key: "", title: "All releases" }, ...columns].map(c => { const on = (release ?? "") === c.key; return <Pressable key={c.key || "all"} testID={`issue-release-${c.key || "all"}`} accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on}
          onPress={() => setRelease(c.key || null)} style={[styles.chip, on && styles.chipOn]}>
          <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.title}</Text>
        </Pressable>; })}
      </ScrollView> : null}
      <Text style={styles.meta}>
        {`${issueCount} open ${issueCount === 1 ? "issue" : "issues"}${blocked ? `, ${blocked} blocked` : ""}.`}
        {columns.length < 2 ? " Ask Agent to add a release to sort issues into it." : project.canWrite && !picked ? " Hold a card, then drag it to a release." : ""}
        {data.stale ? " GitHub isn't answering, so this may be out of date." : ""}
      </Text>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <ScrollView ref={scroller} horizontal scrollEnabled={!drag} contentContainerStyle={styles.row}
        onScroll={e => { scrollX.current = e.nativeEvent.contentOffset.x; }} scrollEventThrottle={16}
        onContentSizeChange={w => { contentWidth.current = w; }}>
        {shown.map((col, index) => <Column key={col.key} column={col} moveTo={columns.filter(c => c.key !== col.key)} over={drag?.over === index && drag.from !== index}
          dragging={drag?.issue.number ?? null} saving={saving} canMove={project.canWrite} canDrag={project.canWrite && !picked}
          onLayout={e => { columnRects.current[index] = { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width }; }}
          onLift={(issue, e) => lift(issue, index, e)} onLetGo={letGo} onMove={move} />)}
      </ScrollView>
      {drag ? <Animated.View pointerEvents="none" style={[styles.floating, { width: drag.w, transform: pos.getTranslateTransform() }]}>
        <Card issue={drag.issue} lifted />
      </Animated.View> : null}
    </View>
  );
}

type LiftEvent = { nativeEvent: { pageX: number; pageY: number; locationX: number; locationY: number } };

function Column({ column, moveTo: others, over, dragging, saving, canMove, canDrag, onLayout, onLift, onLetGo, onMove }: {
  column: BoardColumn; moveTo: BoardColumn[]; over: boolean; dragging: number | null; saving: number | null; canMove: boolean; canDrag: boolean;
  onLayout: (e: LayoutChangeEvent) => void; onLift: (issue: BoardIssue, e: LiftEvent) => void; onLetGo: () => void; onMove: (issue: BoardIssue, milestone: string) => void;
}) {
  const styles = useStyles();
  return (
    <View onLayout={onLayout} style={[styles.column, over && styles.columnOver]}>
      <View style={styles.columnHead}>
        <Text accessibilityRole="header" style={styles.columnTitle}>{column.title}</Text>
        <Text style={styles.columnMeta}>{[column.due ? `Due ${shortDue(column.due)}` : "", `${column.issues.length} ${column.issues.length === 1 ? "issue" : "issues"}`].filter(Boolean).join(" · ")}</Text>
      </View>
      <ScrollView style={styles.columnList} contentContainerStyle={styles.columnBody} nestedScrollEnabled scrollEnabled={dragging === null}>
        {column.issues.length === 0 ? <Text style={styles.columnEmpty}>{over ? "Drop here" : "No issues"}</Text> : null}
        {column.issues.map(issue => <Pressable key={issue.number} accessibilityRole="link"
          accessibilityLabel={`#${issue.number} ${issue.title}${issue.blocker ? `, blocked: ${issue.blocker}` : ""}`}
          accessibilityHint={canDrag ? "Opens on GitHub. Hold to drag it to another release." : "Opens on GitHub"}
          accessibilityActions={canMove ? others.map(c => ({ name: `move-${c.key}`, label: `Move to ${c.title}` })) : undefined}
          onAccessibilityAction={e => { const to = others.find(c => `move-${c.key}` === e.nativeEvent.actionName); if (to) onMove(issue, to.milestone); }}
          onPress={() => void Linking.openURL(issue.url)} onLongPress={canDrag ? e => onLift(issue, e) : undefined} onPressOut={canDrag ? onLetGo : undefined}
          delayLongPress={300} style={({ pressed }) => [pressed && styles.pressed]}>
          <Card issue={issue} ghost={dragging === issue.number} saving={saving === issue.number} />
        </Pressable>)}
      </ScrollView>
    </View>
  );
}

function Card({ issue, lifted, ghost, saving }: { issue: BoardIssue; lifted?: boolean; ghost?: boolean; saving?: boolean }) {
  const styles = useStyles();
  return (
    <View style={[styles.card, lifted && styles.cardLifted, ghost && styles.cardGhost]}>
      <Text style={styles.cardTitle}>{issue.title}</Text>
      {issue.blocker ? <View style={styles.blocker}><Text style={styles.blockerText}><Text style={styles.blockerLead}>Blocked: </Text>{issue.blocker}</Text></View> : null}
      <View style={styles.cardMetaRow}>
        <Text style={styles.cardMeta}>{`#${issue.number}`}</Text>
        {issue.labels.slice(0, 3).map(l => <View key={l} style={styles.label}><Text style={styles.labelText}>{l}</Text></View>)}
        {issue.assignees.length ? <Text style={styles.cardMeta}>{issue.assignees.map(a => `@${a}`).join(" ")}</Text> : null}
        {saving ? <Text style={styles.cardMeta}>Moving…</Text> : null}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles(({ colors, controls }) => StyleSheet.create({
  root: { flex: 1 },
  // On the web, a drag would otherwise select every card's text it passes over.
  dragging: { userSelect: "none" } as ViewStyle,
  bar: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.side, paddingTop: space.xs },
  search: { ...controls.input, flex: 1, maxWidth: 400 },
  // A horizontal list in a column grows to fill it unless told not to: keep the chip row its own height.
  releaseRow: { flexGrow: 0, flexShrink: 0 },
  releases: { gap: space.xs, paddingHorizontal: space.side, paddingTop: space.sm },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.background, maxWidth: 220 },
  chipOn: { backgroundColor: colors.blueSoft, borderColor: colors.blue },
  chipText: { ...typography.label, color: colors.ink },
  chipTextOn: { color: colors.blueDark },
  meta: { ...typography.caption, color: colors.muted, paddingHorizontal: space.side, paddingTop: space.xs },
  empty: { ...typography.caption, color: colors.muted, marginHorizontal: space.side, marginVertical: space.sm },
  error: { ...typography.caption, color: colors.red, marginHorizontal: space.side, marginTop: space.xs },
  row: { gap: space.sm, paddingHorizontal: space.side, paddingTop: space.sm, paddingBottom: space.lg, alignItems: "stretch" },
  column: { width: COLUMN_WIDTH, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.surface },
  columnOver: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  columnHead: { paddingHorizontal: space.sm, paddingTop: space.sm, paddingBottom: space.xs },
  columnTitle: { ...typography.bodyStrong, color: colors.ink },
  columnMeta: { ...typography.caption, color: colors.muted },
  columnList: { flexGrow: 0 },
  columnBody: { gap: space.xs, paddingHorizontal: space.sm, paddingBottom: space.sm },
  columnEmpty: { ...typography.caption, color: colors.muted, paddingVertical: space.md, textAlign: "center" },
  pressed: { opacity: 0.7 },
  card: { minHeight: 44, backgroundColor: colors.background, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: space.sm, gap: space.xxs },
  cardLifted: { borderColor: colors.blue, borderWidth: 2, elevation: 8, shadowColor: colors.ink, shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  cardGhost: { opacity: 0.35 },
  cardTitle: { ...typography.body, color: colors.ink },
  blocker: { backgroundColor: colors.redSoft, borderRadius: radius.sm, paddingHorizontal: space.xs, paddingVertical: space.xxs },
  blockerText: { ...typography.caption, color: colors.ink },
  blockerLead: { ...typography.captionStrong, color: colors.red },
  cardMetaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs },
  cardMeta: { ...typography.meta, color: colors.muted },
  label: { borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: space.xs },
  labelText: { ...typography.meta, color: colors.muted },
  floating: { position: "absolute", left: 0, top: 0, zIndex: 20 },
}));
