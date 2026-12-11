import { inlineMessage, messageBlocks, type Inline } from './message-format.ts';

// "Export as Word document": a whole agent chat as a .docx file, to show someone how Servant was used
// without giving them an account. Built here with no library: a .docx is a zip of a few XML files, and
// this writes the zip "stored" (not compressed), which Word, Pages and Google Docs all open.
// Formatting follows the chat: headings, bold, italics, code, lists, quotes, tables and links.

export type ExportMessage = { who: string; agent?: boolean; when?: string; text: string; files?: string[] };
export type ExportChat = { title: string; subtitle?: string; messages: ExportMessage[] };

// Characters XML 1.0 can't hold at all (control characters other than tab and new line) are dropped.
const invalid = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
const esc = (s: string) => s.replace(invalid, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Run = { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; color?: string; size?: number; underline?: boolean };

function runXml(r: Run): string {
  const props = [
    r.code ? '<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo" w:cs="Menlo"/>' : '',
    r.bold ? '<w:b/>' : '', r.italic ? '<w:i/>' : '', r.strike ? '<w:strike/>' : '',
    r.color ? `<w:color w:val="${r.color}"/>` : '',
    r.size ? `<w:sz w:val="${r.size}"/>` : r.code ? '<w:sz w:val="19"/>' : '',
    r.underline ? '<w:u w:val="single"/>' : '',
    r.code ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '',
  ].join('');
  // New lines inside one paragraph become line breaks; tabs stay tabs.
  const parts = r.text.split('\n').map(line => line.split('\t').map(t => `<w:t xml:space="preserve">${esc(t)}</w:t>`).join('<w:tab/>'));
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${parts.join('<w:br/>')}</w:r>`;
}

class Doc {
  body: string[] = [];
  links: string[] = [];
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
      const linked = group.map(q => runXml({ ...base, text: q.text, bold: base.bold || q.strong, italic: base.italic || q.em, code: q.code, color: '0B57D0', underline: true }));
      out += `<w:hyperlink r:id="${this.link(p.url)}">${linked.join('')}</w:hyperlink>`;
    }
    return out;
  }
  para(content: string, props = '') { this.body.push(`<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${content}</w:p>`); }
  message(text: string, chat: boolean) {
    for (const block of messageBlocks(text, { chat })) {
      switch (block.kind) {
        case 'heading': this.para(this.inline(block.text), `<w:pStyle w:val="Heading${Math.min(Math.max(block.level, 2), 4)}"/>`); break;
        case 'paragraph': this.para(this.inline(block.text)); break;
        case 'quote': this.para(this.inline(block.text, { italic: true, color: '555555' }), '<w:pStyle w:val="Quote"/>'); break;
        case 'list': {
          const marker = block.checked !== undefined ? (block.checked ? '☑' : '☐') : /\d/.test(block.marker) ? block.marker : '•';
          const left = 360 + block.depth * 360;
          this.para(runXml({ text: `${marker}\t` }) + this.inline(block.text), `<w:spacing w:after="40"/><w:ind w:left="${left}" w:hanging="360"/><w:tabs><w:tab w:val="left" w:pos="${left}"/></w:tabs>`);
          break;
        }
        case 'code': this.para(runXml({ text: block.text, code: true }), '<w:pStyle w:val="Code"/>'); break;
        case 'table': this.table(block.header, block.rows); break;
        case 'rule': this.para('', '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="CCCCCC"/></w:pBdr>'); break;
      }
    }
  }
  table(header: string[], rows: string[][]) {
    const cell = (text: string, head: boolean) => `<w:tc><w:tcPr>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${this.inline(text, head ? { bold: true } : {})}</w:p></w:tc>`;
    const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
    this.body.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>`
      + `<w:tblGrid>${header.map(() => '<w:gridCol/>').join('')}</w:tblGrid>`
      + `<w:tr><w:trPr><w:tblHeader/></w:trPr>${header.map(h => cell(h, true)).join('')}</w:tr>`
      + rows.map(r => `<w:tr>${r.map(c => cell(c, false)).join('')}</w:tr>`).join('') + '</w:tbl>');
    // Word needs a paragraph between two tables or after one that ends a cell; an empty one is harmless.
    this.para('', '<w:spacing w:after="0"/>');
  }
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${NS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="666666"/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Speaker"><w:name w:val="Speaker"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="60"/><w:pBdr><w:top w:val="single" w:sz="4" w:space="8" w:color="E0E0E0"/></w:pBdr></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="140" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="40"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="360"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="CCCCCC"/></w:pBdr></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Menlo" w:hAnsi="Menlo" w:cs="Menlo"/><w:sz w:val="19"/></w:rPr></w:style>
</w:styles>`;

/** The .docx file's bytes. */
export function chatDocx(chat: ExportChat): Uint8Array {
  const doc = new Doc();
  doc.para(runXml({ text: chat.title }), '<w:pStyle w:val="Title"/>');
  if (chat.subtitle) doc.para(runXml({ text: chat.subtitle }), '<w:pStyle w:val="Subtitle"/>');
  for (const m of chat.messages) {
    const agent = !!m.agent;
    doc.para(runXml({ text: m.who, bold: true, color: agent ? '0B57D0' : '222222' }) + (m.when ? runXml({ text: `   ${m.when}`, color: '808080', size: 18 }) : ''), '<w:pStyle w:val="Speaker"/>');
    if (m.text.trim()) doc.message(m.text, !agent);
    for (const f of m.files ?? []) doc.para(runXml({ text: `Attached: ${f}`, italic: true, color: '666666' }));
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${doc.body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1260" w:right="1260" w:bottom="1260" w:left="1260" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${doc.links.map((url, i) => `<Relationship Id="rIdLink${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(url)}" TargetMode="External"/>`).join('')}</Relationships>`;
  const enc = new TextEncoder();
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', document],
    ['word/styles.xml', STYLES],
    ['word/_rels/document.xml.rels', rels],
  ].map(([name, text]) => [name!, enc.encode(text!)] as const));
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
