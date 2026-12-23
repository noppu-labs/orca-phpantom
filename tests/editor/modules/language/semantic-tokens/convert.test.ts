// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isSemanticTokensLegend,
  toSemanticTokens,
} from '../../../../../editor/src/modules/language/semantic-tokens/convert.ts';

test('semantic tokens become a Uint32Array', () => {
  assert.deepEqual([...toSemanticTokens({ data: [3, 21, 2, 6, 32] })!.data], [3, 21, 2, 6, 32]);
  assert.equal(toSemanticTokens(null), null);
});

test('semantic tokens need an object with a data list', () => {
  for (const odd of [true, 'abc', [], { data: 'abc' }, { data: null }]) {
    assert.equal(toSemanticTokens(odd), null);
  }
  // Each entry is converted as Uint32Array.from converts it, numbers or not.
  assert.deepEqual([...toSemanticTokens({ data: ['3', 'x'] })!.data], [3, 0]);
});

test('a semantic tokens legend needs to be an object', () => {
  assert.equal(isSemanticTokensLegend({ tokenModifiers: [], tokenTypes: [] }), true);
  assert.equal(isSemanticTokensLegend({ tokenTypes: [] }), true);
  for (const odd of [true, 'abc', [], null]) {
    assert.equal(isSemanticTokensLegend(odd), false);
  }
});

test('semantic tokens leave out an empty or missing result id', () => {
  assert.equal('resultId' in (toSemanticTokens({ data: [], resultId: '' }) ?? {}), false);
  assert.equal('resultId' in (toSemanticTokens({ data: [] }) ?? {}), false);
  assert.equal(toSemanticTokens({ data: [], resultId: 'r' })?.resultId, 'r');
});
