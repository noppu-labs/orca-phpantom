// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  inlayHintsWanted,
  toInlayHint,
} from '../../../../../editor/src/modules/language/inlay-hints/convert.ts';

test('inlay hints move to one-based positions and keep their kind', () => {
  assert.deepEqual(
    toInlayHint({
      position: { line: 12, character: 28 },
      label: 'who:',
      kind: 2,
      tooltip: 'string $who',
      paddingRight: true,
    }),
    {
      label: 'who:',
      position: { lineNumber: 13, column: 29 },
      kind: 2,
      tooltip: 'string $who',
      paddingRight: true,
    }
  );
});

// Why: PHPantom 1.1.0 hints Blade's compiled view (`value:` after `{{`, `args:` in directives), not the code.
test('inlay hints are asked for in PHP only, and only when the server offers them', () => {
  assert.equal(inlayHintsWanted('php', { inlayHintProvider: true }), true);
  assert.equal(inlayHintsWanted('blade', { inlayHintProvider: true }), false);
  assert.equal(inlayHintsWanted('twig', { inlayHintProvider: true }), false);
  assert.equal(inlayHintsWanted('php', {}), false);
});

test('an inlay hint leaves out padding that is false or missing', () => {
  const position = { line: 0, character: 0 };
  for (const extra of [{}, { paddingLeft: false, paddingRight: false }]) {
    const hint = toInlayHint({ position, label: 'x', ...extra });
    assert.equal('paddingLeft' in hint, false);
    assert.equal('paddingRight' in hint, false);
  }
  assert.deepEqual(toInlayHint({ position, label: 'x', paddingLeft: true, paddingRight: true }), {
    label: 'x',
    position: { column: 1, lineNumber: 1 },
    paddingLeft: true,
    paddingRight: true,
  });
});
