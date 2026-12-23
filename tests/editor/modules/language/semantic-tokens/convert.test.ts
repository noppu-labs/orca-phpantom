// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseLegend,
  parseSemanticTokens,
  toSemanticTokens,
} from '../../../../../editor/src/modules/language/semantic-tokens/convert.ts';

test('semantic tokens become a Uint32Array', () => {
  assert.deepEqual([...toSemanticTokens({ data: [3, 21, 2, 6, 32] }).data], [3, 21, 2, 6, 32]);
});

test('parseSemanticTokens takes whole numbers in fives, as sent', () => {
  for (const tokens of [
    { data: [] },
    { data: [3, 21, 2, 6, 32], resultId: 'r' },
    { data: [0, 0, 1, 0, 0, 1, 4, 2, 6, 32], resultId: null },
  ]) {
    assert.equal(parseSemanticTokens(tokens), tokens);
  }
});

test('semantic tokens with a malformed part are none', () => {
  for (const odd of [null, undefined, true, 'abc', [], {}, { data: 'abc' }, { data: null }]) {
    assert.equal(parseSemanticTokens(odd), null, JSON.stringify(odd));
  }
  for (const data of [
    ['3', 'x', 1, 2, 3],
    [3, 21, 2, 6],
    [3, 21, 2, 6, -1],
    [3, 21, 2, 6, 1.5],
    [3, 21, 2, 6, null],
  ]) {
    assert.equal(parseSemanticTokens({ data }), null, JSON.stringify(data));
  }
  assert.equal(parseSemanticTokens({ data: [], resultId: 7 }), null);
});

test('a legend needs both its lists of names', () => {
  const legend = { tokenModifiers: ['static'], tokenTypes: ['class'] };
  assert.equal(parseLegend(legend), legend);
  for (const odd of [
    true,
    'abc',
    [],
    null,
    { tokenTypes: [] },
    { ...legend, tokenModifiers: [7] },
    { ...legend, tokenTypes: 'class' },
  ]) {
    assert.equal(parseLegend(odd), null, JSON.stringify(odd));
  }
});

test('semantic tokens leave out an empty, null or missing result id', () => {
  for (const tokens of [{ data: [] }, { data: [], resultId: '' }, { data: [], resultId: null }]) {
    assert.equal('resultId' in toSemanticTokens(tokens), false);
  }
  assert.equal(toSemanticTokens({ data: [], resultId: 'r' }).resultId, 'r');
});
