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
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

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
  for (const i of issues) if (i.milestone && !open.some(r => same(r.name, i.milestone)) && !named.has(i.milestone.toLowerCase())) named.set(i.milestone.toLowerCase(), i.milestone);
  const columns: BoardColumn[] = [
    { key: "none", milestone: "", title: "No release", due: "", issues: [] },
    ...open.map(r => ({ key: `r:${r.name.toLowerCase()}`, milestone: r.name, title: r.name, due: r.date, issues: [] })),
    ...[...named.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(m => ({ key: `r:${m.toLowerCase()}`, milestone: m, title: m, due: "", issues: [] })),
  ];
  for (const i of shown) (columns.find(c => c.milestone && same(c.milestone, i.milestone)) ?? columns[0]!).issues.push(i);
  return columns.map(c => ({ ...c, issues: orderIssues(c.issues) }));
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
