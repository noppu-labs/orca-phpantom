// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asksFor } from '../../../../../editor/src/modules/language/lsp/not-asked.ts';

const FEATURES = [
  'semanticTokens',
  'inlayHints',
  'codeLens',
  'documentSymbols',
  'signatureHelp',
  'formatting',
  'rename',
] as const;

// Why: PHPantom 1.1.0 answers null to each of these in a Twig file, and the semantic tokens provider treats null as an error.
test('Twig is asked for none of what PHPantom 1.1.0 leaves unanswered there', () => {
  for (const feature of FEATURES) {
    assert.equal(asksFor('twig', feature), false, feature);
    assert.equal(asksFor('php', feature), true, feature);
  }
});

test('Blade is still asked for everything but inlay hints and code lenses', () => {
  for (const feature of FEATURES) {
    assert.equal(
      asksFor('blade', feature),
      feature !== 'inlayHints' && feature !== 'codeLens',
      feature
    );
  }
});
