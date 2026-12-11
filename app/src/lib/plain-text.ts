import { inlineMessage, messageBlocks } from './message-format.ts';

// "Copy as plain text": a message as a person would type it into an email or a document. Markdown marks
// (bold, headings, code ticks, link brackets, table bars) are taken out, lists keep a plain dash or number,
// a table becomes one line a row with tabs between cells (so it also pastes into a spreadsheet), and the
// long dash becomes a short one with spaces.

function inline(text: string): string {
  let out = '';
  const parts = inlineMessage(text);
  for (let i = 0; i < parts.length; i++) {
    const url = parts[i]!.url;
    if (!url) { out += parts[i]!.text; continue; }
    let words = parts[i]!.text;
    while (i + 1 < parts.length && parts[i + 1]!.url === url) words += parts[++i]!.text;
    const shown = url.replace(/^mailto:/i, '');
    // An in-app link means nothing outside Servant: keep only its words.
    out += url.startsWith('/') || words === url || words === shown ? (url.startsWith('/') ? words : shown) : `${words} (${shown})`;
  }
  return out;
}

const dashes = (text: string) => text.replace(/\s*—\s*/g, ' - ').replace(/–/g, '-');

export function plainText(text: string, { chat = false }: { chat?: boolean } = {}): string {
  const lines: string[] = [];
  let prevList = false;
  for (const block of messageBlocks(text, { chat })) {
    if (block.kind === 'rule') { prevList = false; continue; }
    const isList = block.kind === 'list';
    if (lines.length && !(isList && prevList)) lines.push('');
    prevList = isList;
    if (block.kind === 'code') lines.push(block.text);
    else if (block.kind === 'table') for (const row of [block.header, ...block.rows]) lines.push(dashes(row.map(inline).join('\t')).trimEnd());
    else if (block.kind === 'list') {
      const marker = /^\d/.test(block.marker) ? block.marker : '-';
      const indent = '  '.repeat(block.depth);
      const [first = '', ...rest] = dashes(inline(block.text)).split('\n');
      lines.push(`${indent}${marker} ${first}`, ...rest.map(l => `${indent}  ${l}`));
    } else lines.push(dashes(inline(block.text)));
  }
  return lines.join('\n').trim();
}
