import { inlineMessage, messageBlocks, type Inline } from './message-format.ts';

// "Export as Word document": a whole agent chat as a .docx file, to show someone how Servant was used
// without giving them an account. Built here with no library: a .docx is a zip of a few XML files, and
// this writes the zip "stored" (not compressed), which Word, Pages and Google Docs all open.
// Formatting follows the chat: headings, bold, italics, code, lists, quotes, tables and links.

export type ExportMessage = { who: string; agent?: boolean; when?: string; text: string; files?: string[] };
export type ExportChat = { title: string; subtitle?: string; creator?: string; messages: ExportMessage[] };

// Characters XML 1.0 can't hold at all (control characters other than tab and new line) are dropped.
const invalid = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
const esc = (s: string) => s.replace(invalid, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Run = { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; color?: string; size?: number; underline?: boolean; caps?: boolean; spaced?: boolean; shade?: boolean };

// Fonts every reader has: Word on Windows and Mac, Pages, Google Docs. (Calibri is missing on a Mac
// without Office and Menlo on Windows, so those fell back to Times and lost the monospacing.)
const MONO = '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>';
const GREY = '595959';

function runXml(r: Run): string {
  const props = [
    r.code ? MONO : '',
    r.bold ? '<w:b/>' : '', r.italic ? '<w:i/>' : '', r.caps ? '<w:caps/>' : '', r.strike ? '<w:strike/>' : '', r.code ? '<w:noProof/>' : '',
    r.color ? `<w:color w:val="${r.color}"/>` : '', r.spaced ? '<w:spacing w:val="20"/>' : '',
    r.size ? `<w:sz w:val="${r.size}"/><w:szCs w:val="${r.size}"/>` : r.code ? '<w:sz w:val="19"/>' : '',
    r.underline ? '<w:u w:val="single"/>' : '',
    r.code && r.shade !== false ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '',
  ].join('');
  // New lines inside one paragraph become line breaks; tabs stay tabs.
  const parts = r.text.split('\n').map(line => line.split('\t').map(t => `<w:t xml:space="preserve">${esc(t)}</w:t>`).join('<w:tab/>'));
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${parts.join('<w:br/>')}</w:r>`;
}

class Doc {
  body: string[] = [];
  links: string[] = [];
  markers: string[] = [];
  /** The list style for one marker at one depth, made the first time it's used. */
  marker(text: string, depth: number, symbol: boolean): number {
    const left = 720 + depth * 360;
    const font = symbol ? '<w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol"/>' : '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>';
    const lvl = `<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="${esc(text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr><w:rPr>${font}</w:rPr></w:lvl>`;
    let i = this.markers.indexOf(lvl);
    if (i < 0) { this.markers.push(lvl); i = this.markers.length - 1; }
    return i + 1;
  }
  private link(url: string): string {
    let i = this.links.indexOf(url);
    if (i < 0) { this.links.push(url); i = this.links.length - 1; }
    return `rIdLink${i + 1}`;
  }
  inline(text: string, base: Partial<Run> = {}): string {
    let out = '';
    const parts: Inline[] = inlineMessage(text);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      const run = (q: Inline) => runXml({ ...base, text: q.text, bold: base.bold || q.strong, italic: base.italic || q.em, code: q.code, strike: q.strike });
      if (!p.url) { out += run(p); continue; }
      // Neighbouring pieces of one link (a bold word inside it) stay one link.
      const group = [p];
      while (i + 1 < parts.length && parts[i + 1]!.url === p.url) group.push(parts[++i]!);
      // An in-app link means nothing outside Servant: keep only its words.
      if (p.url.startsWith('/') || !/^(https?:|mailto:)/i.test(p.url)) { out += group.map(run).join(''); continue; }
      const linked = group.map(q => runXml({ ...base, text: q.text, bold: base.bold || q.strong, italic: base.italic || q.em, code: q.code, color: '0563C1', underline: true }));
      out += `<w:hyperlink r:id="${this.link(p.url)}">${linked.join('')}</w:hyperlink>`;
    }
    return out;
  }
  para(content: string, props = '') { this.body.push(`<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${content}</w:p>`); }
  message(text: string, chat: boolean) {
    const blocks = messageBlocks(text, { chat });
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i]!;
      switch (block.kind) {
        case 'heading': this.para(this.inline(block.text), `<w:pStyle w:val="Heading${Math.min(Math.max(block.level, 2), 4)}"/>`); break;
        case 'paragraph': this.para(this.inline(block.text)); break;
        case 'quote': this.para(this.inline(block.text, { color: '404040' }), '<w:pStyle w:val="Quote"/>'); break;
        case 'list': {
          // A Word list marker, so every reader lines the text up on the indent (a typed marker and tab
          // landed on the next default tab stop in Pages and others). Each marker is its own fixed text,
          // never a counter, so the chat's own numbers stay as written.
          const box = block.checked !== undefined;
          const marker = box ? (block.checked ? '☑' : '☐') : /\d/.test(block.marker) ? block.marker : '•';
          const last = blocks[i + 1]?.kind !== 'list';
          this.para(this.inline(block.text), `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${this.marker(marker, block.depth, box)}"/></w:numPr><w:spacing w:after="${last ? 140 : 60}"/>`);
          break;
        }
        case 'code': this.para(runXml({ text: block.text, code: true, shade: false }), '<w:pStyle w:val="Code"/>'); break;
        case 'table': this.table(block.header, block.rows); break;
        case 'rule': this.para('', '<w:spacing w:before="0" w:after="140" w:line="120" w:lineRule="exact"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>'); break;
      }
    }
  }
  table(header: string[], rows: string[][]) {
    // Explicit widths: with none, Google Docs and Pages guess. Every row gets the header's number of cells.
    const n = Math.max(1, header.length, ...rows.map(r => r.length));
    const w = Math.floor(TEXT_WIDTH / n);
    const fill = (r: string[]) => Array.from({ length: n }, (_, i) => r[i] ?? '');
    const cell = (text: string, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:after="0" w:line="252" w:lineRule="auto"/></w:pPr>${this.inline(text, head ? { bold: true, size: 20 } : { size: 20 })}</w:p></w:tc>`;
    const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
    const mar = (side: string, v: number) => `<w:${side} w:w="${v}" w:type="dxa"/>`;
    this.body.push(`<w:tbl><w:tblPr><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:tblLayout w:type="autofit"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblCellMar>${mar('top', 60)}${mar('left', 115)}${mar('bottom', 60)}${mar('right', 115)}</w:tblCellMar></w:tblPr>`
      + `<w:tblGrid>${Array.from({ length: n }, () => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`
      + `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${fill(header).map(h => cell(h, true)).join('')}</w:tr>`
      + rows.map(r => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${fill(r).map(c => cell(c, false)).join('')}</w:tr>`).join('') + '</w:tbl>');
    // Word needs a paragraph between two tables or after one that ends a cell; a thin one is harmless.
    this.para('', '<w:spacing w:before="0" w:after="0" w:line="140" w:lineRule="exact"/>');
  }
}

// US Letter with one-inch margins: 12240 - 2 × 1440.
const TEXT_WIDTH = 9360;

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${NS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:color w:val="1A1A1A"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:after="40"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="${GREY}"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Speaker"><w:name w:val="Speaker"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="80"/><w:pBdr><w:top w:val="single" w:sz="6" w:space="8" w:color="BFBFBF"/></w:pBdr></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="40"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="40"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="360"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="10" w:color="BFBFBF"/></w:pBdr></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr>${['top', 'left', 'bottom', 'right'].map(side => `<w:${side} w:val="single" w:sz="4" w:space="4" w:color="F2F2F2"/>`).join('')}</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:before="60" w:after="160" w:line="240" w:lineRule="auto"/><w:ind w:left="80" w:right="80"/></w:pPr><w:rPr>${MONO}<w:noProof/><w:sz w:val="19"/></w:rPr></w:style>
</w:styles>`;

const SETTINGS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings ${NS}><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

// "Page 2 of 5", centred, so printed pages go back in order. Fields are written out in full (begin,
// instruction, separate, end), which Google Docs reads more reliably than the short form.
const FOOT = `<w:rPr><w:color w:val="${GREY}"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>`;
const field = (code: string) => `<w:r>${FOOT}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${FOOT}<w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r>${FOOT}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${FOOT}<w:t>1</w:t></w:r><w:r>${FOOT}<w:fldChar w:fldCharType="end"/></w:r>`;
const FOOTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr ${NS}><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="0"/><w:rPr><w:color w:val="${GREY}"/><w:sz w:val="18"/></w:rPr></w:pPr><w:r>${FOOT}<w:t xml:space="preserve">Page </w:t></w:r>${field('PAGE')}<w:r>${FOOT}<w:t xml:space="preserve"> of </w:t></w:r>${field('NUMPAGES')}</w:p></w:ftr>`;

/** The .docx file's bytes. */
export function chatDocx(chat: ExportChat): Uint8Array {
  const doc = new Doc();
  doc.para(runXml({ text: chat.title }), '<w:pStyle w:val="Title"/>');
  if (chat.subtitle) doc.para(runXml({ text: chat.subtitle }), '<w:pStyle w:val="Subtitle"/>');
  for (const m of chat.messages) {
    // A message with neither words nor files would leave a bare name, and two rules in a row merge in Word.
    if (!m.text.trim() && !m.files?.length) continue;
    const agent = !!m.agent;
    // The name is a small label, so a reply's own headings never outrank it; the timestamp follows inline.
    doc.para(runXml({ text: m.who, bold: true, caps: true, spaced: true, size: 18, color: agent ? '1F3864' : '1A1A1A' }) + (m.when ? runXml({ text: `   ${m.when}`, color: GREY, size: 18 }) : ''), '<w:pStyle w:val="Speaker"/>');
    if (m.text.trim()) doc.message(m.text, !agent);
    for (const f of m.files ?? []) doc.para(runXml({ text: `Attachment: ${f}`, color: GREY, size: 20 }), '<w:spacing w:before="60" w:after="60"/>');
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${doc.body.join('')}<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${doc.links.map((url, i) => `<Relationship Id="rIdLink${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(url)}" TargetMode="External"/>`).join('')}</Relationships>`;
  const enc = new TextEncoder();
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
    ['word/document.xml', document],
    ['word/styles.xml', STYLES],
    ['word/settings.xml', SETTINGS],
    ['word/numbering.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering ${NS}>${doc.markers.map((lvl, i) => `<w:abstractNum w:abstractNumId="${i + 1}"><w:multiLevelType w:val="singleLevel"/>${lvl}</w:abstractNum>`).join('')}${doc.markers.map((_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i + 1}"/></w:num>`).join('')}</w:numbering>`],
    ['word/footer1.xml', FOOTER],
    // The title Word shows in its window and that accessibility checkers ask for.
    ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(chat.title)}</dc:title>${chat.creator ? `<dc:creator>${esc(chat.creator)}</dc:creator>` : ''}</cp:coreProperties>`],
    ['word/_rels/document.xml.rels', rels],
  ].map(([name, text]) => [name!, enc.encode(text!)] as const));
}

const toDate = (at: number | string | null | undefined) => {
  if (at === null || at === undefined || at === '') return undefined;
  const d = new Date(typeof at === 'number' ? at : Date.parse(at));
  return isNaN(d.getTime()) ? undefined : d;
};

/** The full date on a day's first message and only the time on the rest, so the page isn't a column of dates. */
export function messageStamps(times: readonly (number | string | null | undefined)[]): (string | undefined)[] {
  let day = '';
  return times.map(at => {
    const d = toDate(at);
    if (!d) return undefined;
    const today = d.toDateString();
    if (today === day) return d.toLocaleTimeString(undefined, { timeStyle: 'short' });
    day = today;
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  });
}

/** A file name for the export: the chat's title without characters a file system refuses. */
export function exportFileName(title: string): string {
  const base = title.replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return `${base || 'Chat'}.docx`;
}

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip with every entry stored, which is all a .docx needs. */
export function zip(files: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); local.setUint16(10, 0, true); local.setUint16(12, 0x21, true); // 1980-01-01
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, n.length, true); local.setUint16(28, 0, true);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(4, 20, true); dir.setUint16(6, 20, true); dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true); dir.setUint16(12, 0, true); dir.setUint16(14, 0x21, true);
    dir.setUint32(16, crc, true); dir.setUint32(20, data.length, true); dir.setUint32(24, data.length, true);
    dir.setUint16(28, n.length, true); dir.setUint32(42, offset, true);
    chunks.push(new Uint8Array(local.buffer), n, data);
    central.push(new Uint8Array(dir.buffer), n);
    offset += 30 + n.length + data.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of all) { out.set(c, at); at += c.length; }
  return out;
}
