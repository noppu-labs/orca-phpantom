import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isTextEditList,
  toMonacoEdit,
} from '../../../../../editor/src/modules/language/lsp/text-edits.ts';

const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } };

test('a text edit becomes a Monaco range and a text', () => {
  assert.deepEqual(toMonacoEdit({ newText: 'x', range }), {
    range: { endColumn: 5, endLineNumber: 1, startColumn: 1, startLineNumber: 1 },
    text: 'x',
  });
});

test('a list of text edits needs a text and a range in every entry', () => {
  const good = { newText: '', range };
  assert.equal(isTextEditList([]), true);
  assert.equal(isTextEditList([good, good]), true);
  for (const broken of [
    null,
    {},
    { newText: 'x' },
    { range },
    { newText: null, range },
    { newText: 'x', range: { start: range.start } },
    { newText: 'x', range: { ...range, end: { line: -1, character: 0 } } },
  ]) {
    assert.equal(isTextEditList([good, broken]), false, JSON.stringify(broken));
  }
  for (const odd of [null, undefined, 'abc', { 0: good }]) assert.equal(isTextEditList(odd), false);
});
