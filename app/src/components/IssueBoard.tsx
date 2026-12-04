import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Animated, AppState, Linking, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Haptics from "expo-haptics";
import { boardColumns, columnAt, FILTER_PROPERTIES, filterBoard, filterChoices, pillText, propertyTitle, shortDue, splitPast, todayKey, withMove, type BoardColumn, type BoardFilter, type BoardIssue, type FilterProperty, type IssueBoardData } from "../lib/issue-board";
import { getItem, setItem } from "../lib/storage";
import { api, ServerError, type Account, type Project } from "../lib/server";
import { radius, space, typography, useTheme, createThemedStyles, pressedDim } from "../lib/theme";
import { AppIcon } from "./AppIcon";
import { Button } from "./Button";
import { IssueFilterSheet, type Anchor } from "./IssueFilterSheet";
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
  const [searching, setSearching] = useState(false);
  // Notion-style filter pills; "menu" is the one open: the property list, or one pill's values (by index).
  const [filters, setFilters] = useState<BoardFilter[]>([]);
  const [menu, setMenu] = useState<{ kind: "pick" } | { kind: "values"; index: number } | null>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  // Filter, once there are pills, shows or hides their row (as in Notion).
  const [filtersOpen, setFiltersOpen] = useState(true);
  const filterButton = useRef<ComponentRef<typeof View>>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const columns = useMemo(() => data ? boardColumns(data.issues, project.releases, filter) : [], [data, project.releases, filter]);
  // All columns, for "Move to …" and the Release pill's choices; the board shows only what the filters leave.
  // Past releases (date gone by, not shipped) are tucked behind one "N past releases" column unless shown; remembered per project.
  const [showPast, setShowPast] = useState(false);
  const pastKey = `servant.issues.showPast.${project.id}`;
  useEffect(() => { void getItem(pastKey).then(v => setShowPast(v === "1")).catch(() => {}); }, [pastKey]);
  const togglePast = () => { const next = !showPast; setShowPast(next); void setItem(pastKey, next ? "1" : "0").catch(() => {}); };
  const split = useMemo(() => splitPast(columns, todayKey(), showPast, filters), [columns, showPast, filters]);
  const shown = useMemo(() => filterBoard(split.columns, filters), [split.columns, filters]);
  // Past releases begin right after "No release" (releases run soonest first), so that's where their column sits.
  const pastAt = shown[0]?.key === "none" ? 1 : 0;
  // Picking releases in the Release pill shows just those: no "N past releases" column beside them.
  const pastCount = filters.some(f => f.property === "release" && f.values.length) ? 0 : split.past.length;
  const pastIssues = split.past.reduce((n, c) => n + filterBoard([c], filters).reduce((m, x) => m + x.issues.length, 0), 0);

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
  const live = useRef<{ drag: Drag | null; columns: BoardColumn[]; move: typeof move }>({ drag: null, columns: shown, move });
  useEffect(() => { live.current.columns = shown; live.current.move = move; });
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

  const issueCount = shown.reduce((n, c) => n + c.issues.length, 0);
  const blocked = shown.reduce((n, c) => n + c.issues.filter(i => i.blocker).length, 0);
  const allIssues = data.issues;
  const choicesFor = (p: FilterProperty) => filterChoices(p, columns, allIssues);
  // A project with no releases shows no release anywhere: one plain list, no "No release" heading, no Release filter.
  const noReleases = columns.length < 2;
  const unused = FILTER_PROPERTIES.filter(p => !filters.some(f => f.property === p.property) && !(noReleases && p.property === "release"));
  // Where the menu opens: under the thing tapped (a wide screen shows it there; a phone uses a bottom sheet).
  const open = (next: NonNullable<typeof menu>, target: ComponentRef<typeof View> | null) => {
    if (!target) { setAnchor(null); setMenu(next); return; }
    target.measureInWindow((x, y, _w, h) => { setAnchor({ x, y: y + h + space.xxs }); setMenu(next); });
  };
  const addFilter = (property: FilterProperty) => {
    setFilters(f => [...f, { property, values: [] }]);
    setFiltersOpen(true);
    setMenu({ kind: "values", index: filters.length });
  };
  const current = menu?.kind === "values" ? filters[menu.index] : undefined;
  const sheet = menu?.kind === "pick" ? { kind: "pick" as const, properties: unused, onPick: addFilter }
    : current && menu?.kind === "values" ? {
      kind: "values" as const, title: propertyTitle(current.property), choices: choicesFor(current.property), values: current.values,
      onToggle: (v: string) => setFilters(f => f.map((x, k) => k !== menu.index ? x : { ...x, values: x.values.includes(v) ? x.values.filter(y => y !== v) : [...x.values, v] })),
      onRemove: () => setFilters(f => f.filter((_, k) => k !== menu.index)),
    } : null;
  const closeSearch = () => { setFilter(""); setSearching(false); };
  return (
    <View ref={root} style={[styles.root, drag && styles.dragging]} {...pan.panHandlers}>
      <View style={styles.bar}>
        <Text style={styles.count}>
          {`${issueCount} ${issueCount === 1 ? "issue" : "issues"}`}{blocked ? <Text style={styles.countBlocked}>{` · ${blocked} blocked`}</Text> : null}
        </Text>
        {searching ? null : <View style={styles.spacer} />}
        {searching ? <View style={styles.searchBox}>
          <AppIcon name="search" size={16} color={colors.muted} />
          <TextInput accessibilityLabel="Search issues" placeholder="Search" placeholderTextColor={colors.muted} value={filter} onChangeText={setFilter} autoFocus
            onKeyPress={e => { if (e.nativeEvent.key === "Escape") closeSearch(); }} onBlur={() => { if (!filter) setSearching(false); }}
            autoCapitalize="none" autoCorrect={false} style={styles.searchInput} />
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={closeSearch} style={({ pressed }) => [styles.iconButton, pressed && pressedDim]}>
            <AppIcon name="close" size={16} color={colors.muted} />
          </Pressable>
        </View> : null}
        <View ref={filterButton} collapsable={false}>
          <Pressable testID="issue-filter" accessibilityRole="button" accessibilityLabel={filters.length ? `Filter, ${filters.length} on` : "Filter"}
            onPress={() => filters.length ? setFiltersOpen(o => !o) : open({ kind: "pick" }, filterButton.current)}
            style={({ pressed }) => [styles.tool, pressed && styles.toolPressed]}>
            <Text style={[styles.toolText, filters.length > 0 && styles.toolTextOn]}>Filter</Text>
          </Pressable>
        </View>
        {searching ? null : <Pressable testID="issue-search" accessibilityRole="button" accessibilityLabel="Search issues" onPress={() => setSearching(true)}
          style={({ pressed }) => [styles.tool, styles.iconButton, pressed && styles.toolPressed]}>
          <AppIcon name="search" size={18} color={filter ? colors.blue : colors.muted} />
        </Pressable>}
        {searching ? null : <Button label="GitHub" kind="link" compact accessibilityLabel={`Open ${data.repo} issues folder on GitHub`}
          onPress={() => void Linking.openURL(`https://github.com/${data.repo}/tree/${encodeURIComponent(data.branch)}/${data.folder}`)} />}
      </View>
      {filters.length && filtersOpen ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.pillRow} contentContainerStyle={styles.pills}>
        {filters.map((f, index) => <FilterPill key={f.property} text={pillText(f, choicesFor(f.property))} on={f.values.length > 0}
          onPress={target => open({ kind: "values", index }, target)} testID={`issue-filter-${f.property}`} />)}
        {unused.length ? <FilterPill text="Add filter" plus onPress={target => open({ kind: "pick" }, target)} testID="issue-filter-add" /> : null}
        <Pressable accessibilityRole="button" onPress={() => setFilters([])} style={({ pressed }) => [styles.pillHit, pressed && styles.toolPressed]}>
          <Text style={styles.reset}>Reset</Text>
        </Pressable>
      </ScrollView> : null}
      {!issueCount && (filter || filters.length) ? <View style={styles.noMatch}>
        <Text style={styles.noMatchText}>No issues match{filter ? ` “${filter.trim()}”` : ""}{filter && filters.length ? " and these filters" : filters.length ? " these filters" : ""}</Text>
        <Button label="Clear all" kind="link" compact style={styles.clearAll} onPress={() => { closeSearch(); setFilters([]); }} />
      </View> : null}
      <Text style={styles.meta}>
        {noReleases ? "" : project.canWrite && shown.length > 1 && issueCount ? "Hold a card, then drag it to a release." : ""}
        {data.stale ? " GitHub isn't answering, so this may be out of date." : ""}
      </Text>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <ScrollView ref={scroller} horizontal scrollEnabled={!drag} contentContainerStyle={styles.row}
        onScroll={e => { scrollX.current = e.nativeEvent.contentOffset.x; }} scrollEventThrottle={16}
        onContentSizeChange={w => { contentWidth.current = w; }}>
        {shown.map((col, index) => <Fragment key={col.key}>
          {index === pastAt && pastCount ? <PastReleases count={pastCount} issues={pastIssues} shown={showPast} onToggle={togglePast} /> : null}
          <Column column={col} bare={noReleases} moveTo={columns.filter(c => c.key !== col.key)} over={drag?.over === index && drag.from !== index}
          dragging={drag?.issue.number ?? null} saving={saving} canMove={project.canWrite} canDrag={project.canWrite && shown.length > 1}
          onLayout={e => { columnRects.current[index] = { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width }; }}
          onLift={(issue, e) => lift(issue, index, e)} onLetGo={letGo} onMove={move} /></Fragment>)}
        {pastAt >= shown.length && pastCount ? <PastReleases count={pastCount} issues={pastIssues} shown={showPast} onToggle={togglePast} /> : null}
      </ScrollView>
      {drag ? <Animated.View pointerEvents="none" style={[styles.floating, { width: drag.w, transform: pos.getTranslateTransform() }]}>
        <Card issue={drag.issue} lifted />
      </Animated.View> : null}
      <IssueFilterSheet menu={sheet} anchor={anchor} onClose={() => setMenu(null)} />
    </View>
  );
}

// One filter, as a Notion-style pill: "Label: bug ▾". The hit area is 44 tall; the pill drawn inside it is smaller.
function FilterPill({ text, on, plus, onPress, testID }: { text: string; on?: boolean; plus?: boolean; onPress: (target: ComponentRef<typeof View> | null) => void; testID: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const ref = useRef<ComponentRef<typeof View>>(null);
  return <Pressable ref={ref} testID={testID} accessibilityRole="button" onPress={() => onPress(ref.current)} style={({ pressed }) => [styles.pillHit, pressed && styles.toolPressed]}>
    <View style={[styles.pill, on && styles.pillOn, plus && styles.pillPlus]}>
      {plus ? <AppIcon name="plus" size={14} color={colors.muted} /> : null}
      <Text style={[styles.pillText, on && styles.pillTextOn, plus && styles.pillTextPlus]}>{text}</Text>
      {plus ? null : <AppIcon name="chevronDown" size={14} color={on ? colors.blueDark : colors.muted} />}
    </View>
  </Pressable>;
}

type LiftEvent = { nativeEvent: { pageX: number; pageY: number; locationX: number; locationY: number } };

// Notion's "hidden groups": releases whose date has passed fold into one slim column, with Show/Hide.
function PastReleases({ count, issues, shown, onToggle }: { count: number; issues: number; shown: boolean; onToggle: () => void }) {
  const styles = useStyles();
  const what = `${count} past release${count === 1 ? "" : "s"}`;
  return (
    <View style={styles.past} testID="issue-past-releases">
      <Text style={styles.columnTitle}>{what}</Text>
      <Text style={styles.columnCount}>{issues} issue{issues === 1 ? "" : "s"}</Text>
      <Button kind="link" compact label={shown ? "Hide" : "Show"} accessibilityLabel={`${shown ? "Hide" : "Show"} ${what}`} onPress={onToggle} style={styles.pastToggle} />
    </View>
  );
}

function Column({ column, bare, moveTo: others, over, dragging, saving, canMove, canDrag, onLayout, onLift, onLetGo, onMove }: {
  column: BoardColumn; bare?: boolean; moveTo: BoardColumn[]; over: boolean; dragging: number | null; saving: number | null; canMove: boolean; canDrag: boolean;
  onLayout: (e: LayoutChangeEvent) => void; onLift: (issue: BoardIssue, e: LiftEvent) => void; onLetGo: () => void; onMove: (issue: BoardIssue, milestone: string) => void;
}) {
  const styles = useStyles();
  return (
    <View onLayout={onLayout} style={[styles.column, over && styles.columnOver]}>
      {bare ? null : <View style={styles.columnHead}>
        <Text accessibilityRole="header" style={styles.columnTitle}>{column.title}</Text>
        <Text accessibilityLabel={`${column.issues.length} ${column.issues.length === 1 ? "issue" : "issues"}`} style={styles.columnCount}>{column.issues.length}</Text>
        {column.due ? <Text style={styles.columnMeta}>{`Due ${shortDue(column.due)}`}</Text> : null}
      </View>}
      <ScrollView style={styles.columnList} contentContainerStyle={[styles.columnBody, bare && styles.columnBodyBare]} nestedScrollEnabled scrollEnabled={dragging === null}>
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
  // Notion's view toolbar: the count on the left, quiet word buttons on the right.
  bar: { flexDirection: "row", alignItems: "center", gap: space.xxs, paddingLeft: space.side, paddingRight: space.xs, paddingTop: space.xxs, minHeight: 52 },
  count: { ...typography.label, color: colors.ink, flexShrink: 0, marginRight: space.xs },
  spacer: { flex: 1 },
  countBlocked: { color: colors.red },
  tool: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center", paddingHorizontal: space.xs, borderRadius: radius.sm },
  toolPressed: { backgroundColor: colors.surface },
  toolText: { ...typography.body, color: colors.ink },
  toolTextOn: { ...typography.bodyStrong, color: colors.ink },
  iconButton: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center", paddingHorizontal: 0 },
  searchBox: { flexDirection: "row", alignItems: "center", flex: 1, maxWidth: 320, marginLeft: "auto", minHeight: 36, borderRadius: radius.sm, backgroundColor: colors.surface, paddingLeft: space.xs, gap: space.xxs },
  searchInput: { ...typography.typed, color: colors.ink, flex: 1, minWidth: 0, minHeight: 36, paddingVertical: space.xxs, ...(Platform.OS === "web" ? { outlineStyle: "none" } as object : {}) },
  // A horizontal list in a column grows to fill it unless told not to: keep the pill row its own height.
  pillRow: { flexGrow: 0, flexShrink: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  pills: { alignItems: "center", gap: space.xxs, paddingHorizontal: space.side - space.xxs },
  pillHit: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.xxs, borderRadius: radius.sm },
  pill: { flexDirection: "row", alignItems: "center", gap: space.xxs, minHeight: 30, paddingHorizontal: space.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, maxWidth: 260 },
  pillOn: { backgroundColor: colors.blueSoft, borderColor: colors.blueSoft },
  pillPlus: { borderColor: "transparent", paddingHorizontal: space.xxs },
  pillText: { ...typography.caption, color: colors.ink, flexShrink: 1, minWidth: 0 },
  pillTextOn: { color: colors.blueDark },
  pillTextPlus: { color: colors.muted },
  reset: { ...typography.caption, color: colors.muted, paddingHorizontal: space.xs },
  noMatch: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.sm, paddingHorizontal: space.side, paddingTop: space.xs },
  clearAll: { paddingHorizontal: 0 },
  noMatchText: { ...typography.body, color: colors.ink },
  meta: { ...typography.caption, color: colors.muted, paddingHorizontal: space.side, paddingTop: space.xs },
  empty: { ...typography.caption, color: colors.muted, marginHorizontal: space.side, marginVertical: space.sm },
  error: { ...typography.caption, color: colors.red, marginHorizontal: space.side, marginTop: space.xs },
  row: { gap: space.xs, paddingHorizontal: space.side - space.xxs, paddingTop: space.sm, paddingBottom: space.lg, alignItems: "flex-start" },
  // Notion's board: a faint column, its name and a grey count on one line, white cards.
  column: { width: COLUMN_WIDTH, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 2, borderColor: "transparent", maxHeight: "100%" },
  past: { width: COLUMN_WIDTH / 2, backgroundColor: colors.surface, borderRadius: radius.md, padding: space.sm, gap: space.xxs, alignItems: "flex-start" },
  pastToggle: { marginLeft: -space.md },
  columnOver: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  columnHead: { flexDirection: "row", alignItems: "baseline", gap: space.xs, paddingHorizontal: space.sm, paddingTop: space.sm, paddingBottom: space.xs },
  columnTitle: { ...typography.label, color: colors.ink, flexShrink: 1, minWidth: 0 },
  columnCount: { ...typography.caption, color: colors.muted },
  columnMeta: { ...typography.caption, color: colors.muted, marginLeft: "auto" },
  columnList: { flexGrow: 0 },
  columnBody: { gap: space.xs, paddingHorizontal: space.sm, paddingBottom: space.sm },
  columnBodyBare: { paddingTop: space.sm },
  columnEmpty: { ...typography.caption, color: colors.muted, paddingVertical: space.md, textAlign: "center" },
  pressed: { opacity: 0.7 },
  card: { minHeight: 44, backgroundColor: colors.background, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: space.sm, paddingVertical: space.xs, gap: space.xxs,
    shadowColor: colors.ink, shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  cardLifted: { borderColor: colors.blue, borderWidth: 2, elevation: 8, shadowColor: colors.ink, shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  cardGhost: { opacity: 0.35 },
  cardTitle: { ...typography.label, color: colors.ink },
  blocker: { backgroundColor: colors.redSoft, borderRadius: radius.sm, paddingHorizontal: space.xs, paddingVertical: space.xxs },
  blockerText: { ...typography.caption, color: colors.ink },
  blockerLead: { ...typography.captionStrong, color: colors.red },
  cardMetaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs },
  cardMeta: { ...typography.meta, color: colors.muted },
  label: { borderRadius: radius.sm, backgroundColor: colors.surface, paddingHorizontal: space.xxs },
  labelText: { ...typography.meta, color: colors.muted },
  floating: { position: "absolute", left: 0, top: 0, zIndex: 20 },
}));
