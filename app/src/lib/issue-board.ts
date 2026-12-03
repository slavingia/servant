// The Issues board: a project's issues (one Markdown file each in its repo's issues/ folder) in a column per
// release, after a "No release" column. A file's milestone field names its release. Dragging a card to another
// column rewrites that field on GitHub. Pure logic here; the board itself is components/IssueBoard.tsx.

export type BoardIssue = { number: number; file: string; title: string; milestone: string; blocker: string; labels: string[]; assignees: string[]; author: string; jira: string; updated: string; url: string };
export type IssueBoardData = { repo: string; branch: string; folder: string; issues: BoardIssue[]; fetchedAt: number; stale: boolean };
export type BoardRelease = { name: string; date: string; shipped?: unknown };
export type BoardColumn = { key: string; milestone: string; title: string; due: string; issues: BoardIssue[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-10" → "Dec 10". */
export const shortDue = (due: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due); return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}` : ""; };
// A milestone names its release loosely: "December 10 release" or "december 10" is the release "December 10", and
// "December 1" is "December 1 (shipped as 2026.12.2)". Case, a note in brackets and the word "release" don't count.
const releaseKey = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\brelease\b/g, " ").replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => { const k = releaseKey(a); return (k || a.trim().toLowerCase()) === (releaseKey(b) || b.trim().toLowerCase()); };

/** Blocked issues first (they need someone), then by number. */
export function orderIssues(issues: readonly BoardIssue[]): BoardIssue[] {
  return [...issues].sort((a, b) => Number(!!b.blocker) - Number(!!a.blocker) || a.number - b.number);
}

/**
 * "No release", then the project's releases that haven't shipped (soonest first), then any milestone an issue
 * names that isn't one of them (by name), so no issue is ever hidden. A release name matches a milestone in any case.
 */
export function boardColumns(issues: readonly BoardIssue[], releases: readonly BoardRelease[], filter = ""): BoardColumn[] {
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (i: BoardIssue) => words.every(w => `#${i.number} ${i.title} ${i.labels.join(" ")} ${i.assignees.join(" ")} ${i.jira} ${i.blocker ? "blocked" : ""}`.toLowerCase().includes(w));
  const shown = issues.filter(hit);
  const open = releases.filter(r => !r.shipped).sort((a, b) => a.date.localeCompare(b.date));
  const named = new Map<string, string>();
  for (const i of issues) if (i.milestone && !open.some(r => same(r.name, i.milestone)) && !named.has(releaseKey(i.milestone))) named.set(releaseKey(i.milestone), i.milestone);
  const columns: BoardColumn[] = [
    { key: "none", milestone: "", title: "No release", due: "", issues: [] },
    ...open.map(r => ({ key: `r:${r.name.toLowerCase()}`, milestone: r.name, title: r.name, due: r.date, issues: [] })),
    ...[...named.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(m => ({ key: `r:${m.toLowerCase()}`, milestone: m, title: m, due: "", issues: [] })),
  ];
  for (const i of shown) (columns.find(c => c.milestone && same(c.milestone, i.milestone)) ?? columns[0]!).issues.push(i);
  return columns.map(c => ({ ...c, issues: orderIssues(c.issues) }));
}

// Filters, the way Notion does them: a row of "Property: values" pills above the board. Each pill keeps an issue when
// it has any of the chosen values; pills combine with "and". A pill with nothing chosen yet keeps everything.
export type FilterProperty = "release" | "label" | "assignee" | "blocked";
export type BoardFilter = { property: FilterProperty; values: string[] };
export type FilterChoice = { value: string; title: string; count: number };
export const FILTER_PROPERTIES: { property: FilterProperty; title: string }[] = [
  { property: "release", title: "Release" }, { property: "label", title: "Label" }, { property: "assignee", title: "Assignee" }, { property: "blocked", title: "Blocked" },
];
export const NOBODY = "";
const BLOCKED = "blocked", NOT_BLOCKED = "not-blocked";
export const propertyTitle = (property: FilterProperty) => FILTER_PROPERTIES.find(p => p.property === property)!.title;

/** What a pill can be set to: releases are the board's columns (by key), the rest come from the issues, most used first. */
export function filterChoices(property: FilterProperty, columns: readonly BoardColumn[], issues: readonly BoardIssue[]): FilterChoice[] {
  if (property === "release") return columns.map(c => ({ value: c.key, title: c.due ? `${c.title} · ${shortDue(c.due)}` : c.title, count: c.issues.length }));
  if (property === "blocked") {
    const blocked = issues.filter(i => i.blocker).length;
    return [{ value: BLOCKED, title: "Blocked", count: blocked }, { value: NOT_BLOCKED, title: "Not blocked", count: issues.length - blocked }];
  }
  const counts = new Map<string, number>();
  for (const i of issues) for (const v of property === "label" ? i.labels : i.assignees) counts.set(v, (counts.get(v) ?? 0) + 1);
  const choices = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, count]) => ({ value, title: property === "assignee" ? `@${value}` : value, count }));
  if (property === "assignee") choices.push({ value: NOBODY, title: "Nobody", count: issues.filter(i => !i.assignees.length).length });
  return choices;
}

const keeps = (f: BoardFilter, i: BoardIssue) => !f.values.length || (
  f.property === "label" ? i.labels.some(l => f.values.includes(l))
    : f.property === "assignee" ? (i.assignees.length ? i.assignees.some(a => f.values.includes(a)) : f.values.includes(NOBODY))
      : f.property === "blocked" ? f.values.includes(i.blocker ? BLOCKED : NOT_BLOCKED) : true);

/** The columns the filters leave, each with only the issues they keep. A release pill picks columns; the rest pick issues. */
export function filterBoard(columns: readonly BoardColumn[], filters: readonly BoardFilter[]): BoardColumn[] {
  const releases = filters.filter(f => f.property === "release").flatMap(f => f.values);
  return columns.filter(c => !releases.length || releases.includes(c.key)).map(c => ({ ...c, issues: c.issues.filter(i => filters.every(f => keeps(f, i))) }));
}

/** Today as "2026-12-03", in local time, to compare with release dates. */
export const todayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Releases whose date has passed but that haven't shipped. They're tucked away unless shown, or picked in a Release
 * pill. `past` is every one of them (for the "N past releases" divider); `columns` is what the board draws.
 */
export function splitPast(columns: readonly BoardColumn[], today: string, show: boolean, filters: readonly BoardFilter[]): { columns: BoardColumn[]; past: BoardColumn[] } {
  const picked = new Set(filters.filter(f => f.property === "release").flatMap(f => f.values));
  const past = columns.filter(c => c.due && c.due < today && !picked.has(c.key));
  return { columns: show ? [...columns] : columns.filter(c => !past.includes(c)), past };
}

/** A pill's words: "Label", "Label: bug", "Label: bug, ux", "Label: bug +2". */
export function pillText(filter: BoardFilter, choices: readonly FilterChoice[]): string {
  const name = propertyTitle(filter.property);
  const titles = filter.values.map(v => choices.find(c => c.value === v)?.title.split(" · ")[0] ?? v);
  if (!titles.length) return name;
  return `${name}: ${titles.length <= 2 ? titles.join(", ") : `${titles[0]} +${titles.length - 1}`}`;
}

/** Which column a point lands in, from each column's left edge and width; null when outside them all. */
export function columnAt(x: number, rects: readonly ({ x: number; width: number } | undefined)[]): number | null {
  const i = rects.findIndex(r => r && x >= r.x && x < r.x + r.width);
  return i < 0 ? null : i;
}

/** The board with issue `number` moved to `milestone`, before GitHub answers. */
export function withMove<T extends { issues: BoardIssue[] }>(data: T, number: number, milestone: string): T {
  return { ...data, issues: data.issues.map(i => i.number === number ? { ...i, milestone } : i) };
}
