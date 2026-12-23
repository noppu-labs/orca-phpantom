import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerHover } from '../../../../../editor/src/modules/language/hover/provider.ts';
import { position, registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const hover = async (answer: unknown): Promise<unknown> => {
  const { provider, model } = registerFeature(
    registerHover,
    { hoverProvider: true },
    { 'textDocument/hover': answer }
  );
  return provider('registerHoverProvider').provideHover(model, position, token);
};

test('a hover shows PHPantom text over the range it names', async () => {
  const range = { start: { line: 2, character: 4 }, end: { line: 2, character: 9 } };
  const contents = { kind: 'markdown', value: '**Money**' };
  assert.deepEqual(await hover({ contents, range }), {
    contents: [{ value: '**Money**' }],
    range: { endColumn: 10, endLineNumber: 3, startColumn: 5, startLineNumber: 3 },
  });
  assert.deepEqual(await hover({ contents }), { contents: [{ value: '**Money**' }] });
});

test('no answer and one with no text show no hover', async () => {
  for (const answer of [null, { contents: [] }, { contents: '' }]) {
    assert.equal(await hover(answer), null, JSON.stringify(answer));
  }
});
