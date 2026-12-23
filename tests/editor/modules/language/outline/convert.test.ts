// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toDocumentSymbols } from '../../../../../editor/src/modules/language/outline/convert.ts';

test('toDocumentSymbols converts a tree and a flat list', () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 4, character: 1 } };
  const tree = toDocumentSymbols([
    {
      name: 'A',
      kind: 5,
      range,
      selectionRange: range,
      children: [{ name: 'm', kind: 6, range, selectionRange: range }],
    },
  ]) as { kind: number; children: { kind: number }[] }[];
  assert.equal(tree[0].kind, 4);
  assert.equal(tree[0].children[0].kind, 5);
  const flat = toDocumentSymbols([
    { name: 'f', kind: 12, location: { range }, containerName: 'mod' },
  ]) as { detail: string }[];
  assert.equal(flat[0].detail, 'mod');
  assert.deepEqual(toDocumentSymbols(null), []);
});
