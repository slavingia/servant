// Typed results for a script that sent a message through /api/v1 (issue #99, docs/access-tokens.md). The sender asks
// with "structured": true; the agent is asked to end its reply with a fenced `servant-result` JSON block, and this
// reads that block back into a small, fixed shape. It is what the agent reported, not something Servant checked:
// unknown keys are dropped, lists are cut to 20, links must be https, and a block that doesn't parse gives nothing.

export const RESULT_INSTRUCTION = 'The sender asked for results a program can read. End your reply with a fenced code block whose language is servant-result, holding one JSON object with only the keys that apply: "summary" (one or two sentences), "issues" ([{ "number", "url" }]), "pullRequests" ([{ "number", "url" }]), "branches" (names), "commits" (SHAs), "tests" ({ "passed", "failed", "skipped", "command" }). Put in only what you did or saw in this reply.';

const MAX_BLOCK = 8192, MAX_ITEMS = 20;
const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : undefined);
const link = value => { try { const u = new URL(String(value)); return u.protocol === 'https:' ? u.href : undefined; } catch { return undefined; } };
const name = value => (typeof value === 'string' && /^[\w./@+-]{1,200}$/.test(value) ? value : undefined);
const sha = value => (typeof value === 'string' && /^[0-9a-f]{7,64}$/i.test(value) ? value : undefined);
const ref = (item, needs) => {
  if (!item || typeof item !== 'object') return undefined;
  const out = { ...(count(item.number) !== undefined ? { number: item.number } : {}), ...(link(item.url) ? { url: link(item.url) } : {}) };
  return out[needs] !== undefined ? out : undefined;
};
const list = (value, each) => (Array.isArray(value) ? value.slice(0, MAX_ITEMS).map(each).filter(v => v !== undefined) : undefined);

/** The last servant-result block in a reply, as { summary?, issues?, pullRequests?, branches?, commits?, tests? }, or null. */
export function readTurnResult(reply) {
  if (typeof reply !== 'string' || !reply.includes('servant-result')) return null;
  const blocks = [...reply.matchAll(/```servant-result[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/g)];
  const body = blocks.at(-1)?.[1];
  if (!body || body.length > MAX_BLOCK) return null;
  let raw;
  try { raw = JSON.parse(body); } catch { return null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const tests = raw.tests && typeof raw.tests === 'object' && !Array.isArray(raw.tests) ? Object.fromEntries(Object.entries({
    passed: count(raw.tests.passed), failed: count(raw.tests.failed), skipped: count(raw.tests.skipped), command: text(raw.tests.command, 200),
  }).filter(([, v]) => v !== undefined)) : undefined;
  const result = Object.fromEntries(Object.entries({
    summary: text(raw.summary, 500),
    issues: list(raw.issues, item => ref(item, 'number')),
    pullRequests: list(raw.pullRequests, item => ref(item, 'url') || ref(item, 'number')),
    branches: list(raw.branches, name),
    commits: list(raw.commits, sha),
    tests: tests && Object.keys(tests).length ? tests : undefined,
  }).filter(([, v]) => v !== undefined));
  return Object.keys(result).length ? result : null;
}
