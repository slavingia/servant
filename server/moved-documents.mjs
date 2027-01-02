// Documents was removed. A project's shared pages are the team's words, and its agent was told them, so each becomes one
// of the project's files the first time a server without Documents starts. Nothing is taken out of messages.db: every
// page stays in `wiki_pages`, and the private ones and those outside a project are only there (docs/records-management.md).
const fileName = (title, taken) => {
  const base = String(title).trim().slice(0, 160) || "Untitled";
  for (let n = 1; ; n += 1) { const name = `${base}${n > 1 ? ` ${n}` : ""}.md`; if (!taken.has(name.toLowerCase())) { taken.add(name.toLowerCase()); return name; } }
};

/** Copies shared pages into their project's files, once per project. Returns how many were copied. */
export function moveDocuments({ db, projects, files, now = Date.now }) {
  const has = table => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!has("wiki_pages") || !["project_id", "private"].every(name => db.prepare("PRAGMA table_info(wiki_pages)").all().some(c => c.name === name))) return 0;
  db.exec("CREATE TABLE IF NOT EXISTS wiki_moved (project_id TEXT PRIMARY KEY, moved_at INTEGER NOT NULL)");
  const waiting = db.prepare("SELECT DISTINCT project_id AS id FROM wiki_pages WHERE project_id IS NOT NULL AND private=0 AND project_id NOT IN (SELECT project_id FROM wiki_moved)").all();
  let copied = 0;
  for (const { id } of waiting) {
    const project = projects.byId(id);
    if (!project) continue;
    const taken = new Set(project.files.map(file => String(file.name).toLowerCase()));
    const pages = db.prepare("SELECT title, body FROM wiki_pages WHERE project_id=? AND private=0 ORDER BY position, created_at").all(id).filter(page => page.body.trim());
    // The limit on how many files a project holds is for adding more by hand: a page is never left behind because of it.
    const added = pages.map(page => files.add({ id, files: [] }, fileName(page.title, taken), Buffer.from(`# ${page.title}\n\n${page.body.trim()}\n`), now()));
    if (added.length) projects.mutate(data => { data.projects.find(p => p.id === id).files.push(...added); });
    db.prepare("INSERT INTO wiki_moved VALUES (?,?)").run(id, now());
    copied += added.length;
  }
  return copied;
}
