import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseHover } from '../../../../../editor/src/modules/language/hover/convert.ts';

const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } };

test('parseHover takes a text of any shape, with or without a range, as sent', () => {
  for (const hover of [
    { contents: 'x' },
    { contents: { kind: 'markdown', value: 'x' }, range },
    { contents: ['x', { language: 'php', value: 'y' }], range: null },
  ]) {
    assert.equal(parseHover(hover), hover);
  }
});

test('a hover with a malformed part is no hover', () => {
  for (const broken of [
    {},
    { contents: null },
    { contents: { kind: 'markdown' } },
    { contents: 'x', range: { start: range.start } },
  ]) {
    assert.equal(parseHover(broken), null, JSON.stringify(broken));
  }
  for (const odd of [null, undefined, true, 'abc', 3, []]) assert.equal(parseHover(odd), null);
});
