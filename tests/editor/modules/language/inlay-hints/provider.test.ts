import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerInlayHints } from '../../../../../editor/src/modules/language/inlay-hints/provider.ts';
import { registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const setup = (answer: unknown) =>
  registerFeature(
    registerInlayHints,
    { inlayHintProvider: true },
    { 'textDocument/inlayHint': answer }
  );
const lines = { endColumn: 1, endLineNumber: 40, startColumn: 1, startLineNumber: 11 };

test('inlay hints are asked for the lines shown, and come back in Monaco’s positions', async () => {
  const { asked, model, provider } = setup([
    { kind: 2, label: 'amount:', position: { line: 11, character: 8 } },
  ]);
  const { hints } = await provider('registerInlayHintsProvider').provideInlayHints(
    model,
    lines,
    token
  );
  assert.deepEqual(asked[0]?.params, {
    range: { end: { character: 0, line: 39 }, start: { character: 0, line: 10 } },
  });
  assert.deepEqual(hints, [{ kind: 2, label: 'amount:', position: { column: 9, lineNumber: 12 } }]);
});

// Why null and not an empty list: no answer means not now, and an empty list would take the hints away.
test('no answer is not "no hints"', async () => {
  const { model, provider } = setup(null);
  assert.equal(
    await provider('registerInlayHintsProvider').provideInlayHints(model, lines, token),
    null
  );
});
