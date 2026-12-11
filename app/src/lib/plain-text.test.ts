import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainText } from './plain-text.ts';

test('markdown marks come out and the words stay', () => {
  const md = '## Next steps\n\n**Done:** the build is up — test it.\n\n- First `npm ci`\n- See [the guide](https://example.com/guide)\n  1. nested\n\n---\n\n> quoted _line_';
  assert.equal(plainText(md), 'Next steps\n\nDone: the build is up - test it.\n\n- First npm ci\n- See the guide (https://example.com/guide)\n  1. nested\n\nquoted line');
});

test('tables become tab-separated rows, links that are their own words stay once', () => {
  assert.equal(plainText('| Who | When |\n|---|---|\n| **Hai** | Dec 3 |\n\nhttps://example.com and [x@y.gov](mailto:x@y.gov) and [chat](/chat/cht_1)'),
    'Who\tWhen\nHai\tDec 3\n\nhttps://example.com and x@y.gov and chat');
});

test('code blocks keep their text exactly and plain text is unchanged', () => {
  assert.equal(plainText('Run:\n\n```sh\nnpm test -- --a\n```'), 'Run:\n\nnpm test -- --a');
  assert.equal(plainText('just a line'), 'just a line');
});
