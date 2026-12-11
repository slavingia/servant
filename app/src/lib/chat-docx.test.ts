import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { chatDocx, exportFileName, messageStamps, zip } from './chat-docx.ts';

// Reads back a stored zip the way an unzip tool would: from the central directory.
function entries(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true);
    const data = bytes.subarray(start, start + size);
    out.set(name, view.getUint16(local + 8, true) ? inflateRawSync(data).toString() : new TextDecoder().decode(data));
    at += 46 + nameLength;
  }
  return out;
}

test('a chat becomes a Word document with each message under who wrote it', () => {
  const files = entries(chatDocx({ title: 'Plan the release', subtitle: 'Exported from Servant', creator: 'Example', messages: [
    { who: 'Pat Tester', when: 'Dec 11, 2026, 3:04 PM', text: 'What is left for **January 14**?' },
    { who: 'Agent', agent: true, text: '## Left\n\n- Design\n- QA & content <soon>\n\n| Who | When |\n|---|---|\n| Jo Park | Dec 3 |\n\nSee [the plan](https://example.gov/plan) and [this chat](/chat/cht_1).', files: ['plan.pdf'] },
  ] }));
  assert.deepEqual([...files.keys()].sort(), ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/footer1.xml', 'word/numbering.xml', 'word/settings.xml', 'word/styles.xml']);
  // Every part is listed, so Word opens it without a repair prompt, and in its current layout mode.
  for (const part of ['/word/numbering.xml', '/word/settings.xml', '/word/footer1.xml', '/docProps/core.xml']) assert.ok(files.get('[Content_Types].xml')!.includes(`PartName="${part}"`), part);
  assert.match(files.get('word/settings.xml')!, /compatibilityMode" w:uri="http:\/\/schemas.microsoft.com\/office\/word" w:val="15"/);
  assert.match(files.get('word/footer1.xml')!, /PAGE .*NUMPAGES/s);
  assert.match(files.get('docProps/core.xml')!, /<dc:title>Plan the release<\/dc:title><dc:creator>Example<\/dc:creator>/);
  assert.ok(!files.get('word/styles.xml')!.includes('Calibri') && !files.get('word/styles.xml')!.includes('Menlo'));
  const doc = files.get('word/document.xml')!;
  for (const words of ['Plan the release', 'Pat Tester', 'Dec 11, 2026, 3:04 PM', 'January 14', 'QA &amp; content &lt;soon&gt;', 'Jo Park', 'Attachment: plan.pdf', 'this chat']) assert.ok(doc.includes(words), words);
  assert.match(doc, /<w:b\/>.*January 14/);
  assert.match(doc, /w:val="Heading2"/);
  assert.match(doc, /<w:tbl>/);
  // An outside link stays a link; an in-app one keeps only its words.
  assert.match(doc, /<w:hyperlink r:id="rIdLink1">.*the plan/);
  assert.equal((doc.match(/<w:hyperlink/g) ?? []).length, 1);
  assert.match(files.get('word/_rels/document.xml.rels')!, /Target="https:\/\/example.gov\/plan" TargetMode="External"/);
  assert.ok(!doc.includes('**') && !doc.includes('## '));
});

test('tables get one width per column, and short rows are padded to the header', () => {
  const doc = entries(chatDocx({ title: 't', messages: [{ who: 'Agent', agent: true, text: '| A | B | C |\n|---|---|---|\n| 1 | 2 |' }] })).get('word/document.xml')!;
  assert.equal((doc.match(/<w:gridCol w:w="3120"\/>/g) ?? []).length, 3);
  assert.equal((doc.match(/<w:tc>/g) ?? []).length, 6);
});

test('list markers stay as the chat wrote them, and one marker shares one list style', () => {
  const files = entries(chatDocx({ title: 't', messages: [{ who: 'Agent', agent: true, text: '- a\n- b\n\n3. c\n4. d' }] }));
  const numbering = files.get('word/numbering.xml')!;
  for (const marker of ['•', '3.', '4.']) assert.ok(numbering.includes(`<w:lvlText w:val="${marker}"/>`), marker);
  assert.equal((numbering.match(/<w:num /g) ?? []).length, 3);
  assert.equal((files.get('word/document.xml')!.match(/<w:numId w:val="1"\/>/g) ?? []).length, 2);
});

test('a message with no words and no files is left out', () => {
  const doc = entries(chatDocx({ title: 't', messages: [{ who: 'Agent', agent: true, text: '  ' }, { who: 'Jo Park', text: 'hi' }] })).get('word/document.xml')!;
  assert.ok(!doc.includes('>Agent<') && doc.includes('>Jo Park<'));
});

test('characters XML cannot hold are dropped rather than breaking the file', () => {
  const doc = entries(chatDocx({ title: 'a\u0001b', messages: [{ who: 'Agent', agent: true, text: 'x\u0007y' }] })).get('word/document.xml')!;
  assert.ok(doc.includes('>ab<') && doc.includes('>xy<'));
});

test('the zip checksums match what node computes', () => {
  const bytes = zip([['a.txt', new TextEncoder().encode('hello')]]);
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(14, true), 0x3610a686); // crc32("hello")
});

test('file names come from the title, without characters a file system refuses', () => {
  assert.equal(exportFileName('Q4: plan / "draft"?'), 'Q4 plan draft.docx');
  assert.equal(exportFileName('  '), 'Chat.docx');
});

test('the date shows on a day\'s first message, and only the time after it', () => {
  const day = (h: number, d = 11) => new Date(2026, 11, d, h).getTime();
  const [first, second, nextDay, none] = messageStamps([day(9), day(10), day(9, 12), null]);
  assert.match(first!, /2026/);
  assert.doesNotMatch(second!, /2026/);
  assert.match(nextDay!, /2026/);
  assert.equal(none, undefined);
});
