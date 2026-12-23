import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pageOutlineCutNotifier } from '../../../../../editor/src/modules/language/outline/outline-note.ts';
import { registerOutline } from '../../../../../editor/src/modules/language/outline/provider.ts';
import { registerFeature, token } from '../../../../helpers/fake-monaco.ts';
import { withNotes } from '../../../../helpers/notes.ts';

const setup = (
  capabilities: Record<string, unknown>,
  answers: Record<string, unknown> = {},
  language = 'php',
  truncated = 0
) =>
  registerFeature(
    (feature) => registerOutline(feature, pageOutlineCutNotifier()),
    capabilities,
    answers,
    language,
    truncated
  );

test('the outline provider keeps the well-formed symbols and answers null for an answer that is no list', async () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } };
  const good = { name: 'A', kind: 5, range, selectionRange: range };
  for (const [answer, names] of [
    [[good, { name: 1 }], ['A']],
    [{ name: 'A' }, null],
    [null, null],
  ] as const) {
    const { provider, model } = setup(
      { documentSymbolProvider: true },
      { 'textDocument/documentSymbol': answer }
    );
    const symbols = await provider('registerDocumentSymbolProvider').provideDocumentSymbols(
      model,
      token
    );
    assert.deepEqual(symbols?.map((symbol: { name: string }) => symbol.name) ?? null, names);
  }
});

test('an outline the worker cut says so in a note', async () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } };
  const good = { name: 'A', kind: 5, range, selectionRange: range };
  const notes = await withNotes(async () => {
    const { provider, model } = setup(
      { documentSymbolProvider: true },
      { 'textDocument/documentSymbol': [good] },
      'php',
      4520
    );
    await provider('registerDocumentSymbolProvider').provideDocumentSymbols(model, token);
  });
  assert.deepEqual(notes, [
    'The outline was too large to send whole: its last 4,520 symbols, and their author rows, are left out.',
  ]);
});
