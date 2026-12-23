// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  fromLspRange,
  toLspContentChange,
  toLspPosition,
  toLspRange,
} from '../../../../../editor/src/modules/language/lsp/positions.ts';

test('positions and ranges convert between 0-based LSP and 1-based Monaco, and back', () => {
  assert.deepEqual(toLspPosition({ lineNumber: 3, column: 5 }), { line: 2, character: 4 });
  const range = { start: { line: 0, character: 0 }, end: { line: 2, character: 7 } };
  assert.deepEqual(fromLspRange(range), {
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 3,
    endColumn: 8,
  });
  assert.deepEqual(toLspRange(fromLspRange(range)), range);
});

test('content changes keep Monaco ranges as zero-based LSP ranges', () => {
  assert.deepEqual(
    toLspContentChange({
      range: { startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 5 },
      text: 'x',
    }),
    { range: { start: { line: 1, character: 2 }, end: { line: 1, character: 4 } }, text: 'x' }
  );
});
