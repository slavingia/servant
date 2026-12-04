import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { AppIcon } from "./AppIcon";
import { Button, IconButton } from "./Button";
import { WikiAbbreviations } from "./WikiAbbreviations";
import { WikiPage } from "./WikiPage";
import { useWideLayout } from "../lib/layout";
import type { Account } from "../lib/server";
import { useProjects } from "../lib/projects-store";
import { createThemedStyles, space, typography, useTheme } from "../lib/theme";
import { ABBREVIATIONS_PAGE, ABBREVIATIONS_TITLE, UNTITLED, WIKI_MAX_DEPTH, documentPlaceName, documentSections, wikiAncestors, wikiDepth, wikiMarkLabel, wikiOpened, type DocumentPlace, type WikiPageSummary, type WikiRow } from "../lib/wiki";
import { wikiApi } from "../lib/wiki-api";
import { ServeLoader } from "./ServeLoader";

// Documents: a tree of pages on the left, one section per place (the workspace, then each project), and the open
// page beside it. Pages are added, and subpages put under them, from the tree; the page itself is for reading and
// for asking Agent to change it. On a phone there is room for one of the two, so the tree is the screen and a page
// opens over it. With `projectId` (a project's Documents tab) only that project's documents show, and opening one
// stays on the project's page.
export function Documents({ account, projectId }: { account: Account; projectId?: string }) {
  const styles = useStyles();
  const wide = useWideLayout();
  const embedded = projectId !== undefined;
  const projects = useProjects();
  const places: DocumentPlace[] = useMemo(() => (projects?.list ?? []).filter(project => project.id !== projects?.vibeProject || project.id === projectId)
    .map(project => ({ id: project.id, name: project.name, canWrite: project.canWrite })), [projectId, projects]);
  const params = useLocalSearchParams<{ page?: string }>();
  const [pages, setPages] = useState<WikiPageSummary[] | null>(null);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  // The page that was just made, so it opens ready to be written.
  const [fresh, setFresh] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; pending.current?.abort(); }; }, []);

  const load = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const next = await wikiApi.list(account, controller.signal, projectId);
      if (mounted.current && !controller.signal.aborted) { setPages(next.pages); setError(""); }
    } catch (reason) {
      if (mounted.current && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Couldn't load documents. Try again.");
    }
  }, [account, projectId]);
  useFocusEffect(useCallback(() => { void load(); return () => pending.current?.abort(); }, [load]));

  const chosen = typeof params.page === "string" && params.page ? params.page : null;
  // A wide window always has a page beside the tree; a phone shows the tree until one is chosen.
  const sections = useMemo(() => documentSections(pages ?? [], places, closed, projectId), [pages, places, closed, projectId]);
  const landing = sections.flatMap(section => section.rows).find(row => !row.special)?.id ?? (embedded ? null : ABBREVIATIONS_PAGE);
  const open = chosen ?? (wide && pages ? landing : null);
  const show = useCallback((id: string | null) => {
    if (id === null) { if (router.canGoBack() && !wide) router.back(); else router.setParams({ page: undefined }); return; }
    // Opening a page opens the branches that would hide it in the tree.
    if (pages) setClosed(current => wikiOpened(pages, id, current));
    // On a phone the page is a step forward, so Back returns to the tree; beside the tree it replaces what is open.
    if (wide || chosen || embedded) router.setParams({ page: id }); else router.push({ pathname: "/documents", params: { page: id } });
  }, [chosen, embedded, pages, wide]);

  const create = async (parentId: string | null, place: string | null) => {
    if (creating) return;
    setCreating(true); setError("");
    try {
      const page = await wikiApi.create(account, { title: UNTITLED, ...(parentId ? { parentId } : { projectId: place }) });
      if (!mounted.current) return;
      setPages(current => [...(current ?? []), page]);
      if (parentId) setClosed(current => { const next = new Set(current); next.delete(parentId); return next; });
      setFresh(page.id); show(page.id);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "Couldn't add a document. Try again.");
    } finally { if (mounted.current) setCreating(false); }
  };
  const toggle = (id: string) => setClosed(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const tree = <ScrollView testID="wiki-tree" style={wide ? styles.treeWide : styles.treeNarrow} contentContainerStyle={styles.treeContent} keyboardShouldPersistTaps="handled">
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {!pages && !error ? <ServeLoader accessibilityLabel="Loading documents" style={styles.loading} /> : null}
    {pages ? sections.map(section => <View key={section.key} testID={`documents-section-${section.projectId ?? "workspace"}`} style={styles.section}>
      <View style={styles.sectionHead}>
        {/* A project's own tab needs no heading: the project is the page. */}
        {embedded ? null : <Text accessibilityRole="header" style={styles.sectionTitle}>{section.title}</Text>}
        {section.canAdd ? <Button testID={`documents-new-${section.projectId ?? "workspace"}`} label="New document" accessibilityLabel={`New document in ${section.title}`} kind="link" compact busy={creating} onPress={() => void create(null, section.projectId)} /> : null}
      </View>
      {section.rows.map(row => <TreeRow key={row.id} row={row} current={row.id === open} canAdd={section.canAdd && !row.special && wikiDepth(pages, row.id) < WIKI_MAX_DEPTH}
        onOpen={() => show(row.id)} onToggle={() => toggle(row.id)} onAdd={() => void create(row.id, section.projectId)} />)}
      {!section.rows.length ? <Text style={styles.hint}>{section.canAdd ? "No documents yet. Architecture, security and decisions belong here." : "No documents yet."}</Text> : null}
    </View>) : null}
  </ScrollView>;

  if (!open) return <View style={[styles.root, wide && embedded && styles.split]}>{tree}{wide && embedded ? <View style={styles.pane} /> : null}</View>;

  const path = pages && open !== ABBREVIATIONS_PAGE ? wikiAncestors(pages, open) : [];
  const openPage = pages?.find(page => page.id === open);
  const crumbs = [...(!embedded && openPage ? [documentPlaceName(openPage, places)] : []), ...path.map(page => page.title)];
  const header = <View style={styles.crumbs}>
    {!wide ? <Button label="All documents" kind="link" compact onPress={() => show(null)} /> : null}
    {crumbs.length ? <Text testID="wiki-crumbs" style={styles.crumb}>{crumbs.join(" / ")}</Text> : null}
  </View>;
  const pane = open === ABBREVIATIONS_PAGE
    ? <WikiAbbreviations account={account} header={<>{header}<Text accessibilityRole="header" style={styles.title}>{ABBREVIATIONS_TITLE}</Text></>} />
    : <WikiPage key={open} account={account} id={open} header={header} fresh={fresh === open} place={openPage?.projectId ? documentPlaceName(openPage, places) : "everyone"}
        onSaved={() => { setFresh(null); void load(); }}
        onDeleted={page => { setPages(current => current?.filter(item => item.id !== page.id) ?? null); if (wide) router.setParams({ page: page.parentId ?? undefined }); else show(null); void load(); }} />;
  return <View style={[styles.root, wide && styles.split]}>
    {wide ? tree : null}
    <View style={styles.pane}>{open ? pane : null}</View>
  </View>;
}

function TreeRow({ row, current, canAdd, onOpen, onToggle, onAdd }: { row: WikiRow; current: boolean; canAdd: boolean; onOpen: () => void; onToggle: () => void; onAdd: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return <View testID={`wiki-row-${row.id}`} style={[styles.row, current && styles.rowCurrent, { paddingLeft: space.xs + row.depth * space.md }]}>
    {row.hasChildren
      ? <Pressable accessibilityRole="button" accessibilityLabel={`${row.open ? "Hide" : "Show"} the pages under ${row.title}`} accessibilityState={{ expanded: row.open }} aria-expanded={row.open}
          onPress={onToggle} style={({ pressed }) => [styles.disclosure, pressed && styles.pressed]}>
          <AppIcon name={row.open ? "chevronDown" : "chevronRight"} size={16} color={colors.muted} />
        </Pressable>
      : <View style={styles.disclosure}>{row.special ? <AppIcon name="code" size={16} color={colors.muted} /> : row.kind ? <AppIcon name="megaphone" size={16} color={colors.muted} /> : null}</View>}
    <Pressable accessibilityRole="link" accessibilityLabel={[row.title, row.private ? "Private" : "", wikiMarkLabel(row.kind) ?? ""].filter(Boolean).join(". ")} aria-current={current ? "page" : undefined} onPress={onOpen} style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
      <View style={styles.rowLine}>
        <Text style={[styles.rowTitle, current && styles.rowTitleCurrent]}>{row.title}</Text>
        {row.private ? <AppIcon name="lock" size={14} color={colors.muted} /> : null}
      </View>
      {/* A marked page says what reads it, under its name. */}
      {wikiMarkLabel(row.kind) ? <Text testID={`wiki-mark-${row.id}`} style={styles.rowMark}>{wikiMarkLabel(row.kind)}</Text> : null}
    </Pressable>
    {canAdd ? <IconButton icon="plus" label={`Add a page under ${row.title}`} onPress={onAdd} /> : null}
  </View>;
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  split: { flexDirection: "row" },
  pane: { flex: 1, minWidth: 0 },
  treeWide: { flexGrow: 0, flexShrink: 0, flexBasis: "32%", maxWidth: 320, minWidth: 220, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line, backgroundColor: colors.background },
  treeNarrow: { flex: 1 },
  treeContent: { paddingVertical: space.sm, paddingHorizontal: space.xs },
  section: { paddingBottom: space.md },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, paddingHorizontal: space.xs, gap: space.sm },
  sectionTitle: { ...typography.label, color: colors.muted, flexShrink: 1, minWidth: 0 },
  rowLine: { flexDirection: "row", alignItems: "center", gap: space.xs },
  row: { flexDirection: "row", alignItems: "center", minHeight: 44, borderRadius: space.xs },
  rowCurrent: { backgroundColor: colors.blueSoft },
  disclosure: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  rowMain: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: "center", paddingVertical: space.xs },
  rowTitle: { ...typography.body, color: colors.ink, flexShrink: 1, minWidth: 0 },
  rowTitleCurrent: { ...typography.bodyStrong, color: colors.ink },
  rowMark: { ...typography.caption, color: colors.muted },
  pressed: { opacity: 0.6 },
  hint: { ...typography.body, color: colors.muted, padding: space.sm },
  error: { ...typography.body, color: colors.red, padding: space.sm },
  loading: { paddingVertical: space.lg },
  crumbs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.sm },
  crumb: { ...typography.caption, color: colors.muted },
  title: { ...typography.title, color: colors.ink, marginBottom: space.xs },
}));
