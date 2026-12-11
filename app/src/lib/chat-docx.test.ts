import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { chatDocx, exportFileName, zip } from './chat-docx.ts';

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
  const files = entries(chatDocx({ title: 'Plan the release', subtitle: 'Exported from Servant', messages: [
    { who: 'Pat Tester', when: 'Dec 11, 2026, 3:04 PM', text: 'What is left for **January 14**?' },
    { who: 'Agent', agent: true, text: '## Left\n\n- Design\n- QA & content <soon>\n\n| Who | When |\n|---|---|\n| Jo Park | Dec 3 |\n\nSee [the plan](https://example.gov/plan) and [this chat](/chat/cht_1).', files: ['plan.pdf'] },
  ] }));
  assert.deepEqual([...files.keys()].sort(), ['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml']);
  const doc = files.get('word/document.xml')!;
  for (const words of ['Plan the release', 'Pat Tester', 'Dec 11, 2026, 3:04 PM', 'January 14', 'QA &amp; content &lt;soon&gt;', 'Jo Park', 'Attached: plan.pdf', 'this chat']) assert.ok(doc.includes(words), words);
  assert.match(doc, /<w:b\/>.*January 14/);
  assert.match(doc, /w:val="Heading2"/);
  assert.match(doc, /<w:tbl>/);
  // An outside link stays a link; an in-app one keeps only its words.
  assert.match(doc, /<w:hyperlink r:id="rIdLink1">.*the plan/);
  assert.equal((doc.match(/<w:hyperlink/g) ?? []).length, 1);
  assert.match(files.get('word/_rels/document.xml.rels')!, /Target="https:\/\/example.gov\/plan" TargetMode="External"/);
  assert.ok(!doc.includes('**') && !doc.includes('## '));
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
