import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerFormatting } from '../../../../../editor/src/modules/language/formatting/provider.ts';
import { registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } };
const good = { newText: 'x', range };
const options = { insertSpaces: true, tabSize: 4 };

/** What formatting the whole document and a part of it gives for one answer. */
async function format(answer: unknown): Promise<unknown[]> {
  const { provider, model } = registerFeature(
    registerFormatting,
    { documentFormattingProvider: true, documentRangeFormattingProvider: true },
    { 'textDocument/formatting': answer, 'textDocument/rangeFormatting': answer }
  );
  const part = { endColumn: 5, endLineNumber: 1, startColumn: 1, startLineNumber: 1 };
  return [
    await provider('registerDocumentFormattingEditProvider').provideDocumentFormattingEdits(
      model,
      options,
      token
    ),
    await provider(
      'registerDocumentRangeFormattingEditProvider'
    ).provideDocumentRangeFormattingEdits(model, part, options, token),
  ];
}

test('formatting gives the edits PHPantom sent', async () => {
  const edit = {
    range: { endColumn: 5, endLineNumber: 1, startColumn: 1, startLineNumber: 1 },
    text: 'x',
  };
  assert.deepEqual(await format([good]), [[edit], [edit]]);
});

// Why: applying the edits that can be read would leave the file half formatted.
test('formatting with one malformed edit changes nothing', async () => {
  for (const answer of [null, {}, [good, null], [good, { newText: 'y' }]]) {
    assert.deepEqual(await format(answer), [null, null], JSON.stringify(answer));
  }
});
