import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerSemanticTokens } from '../../../../../editor/src/modules/language/semantic-tokens/provider.ts';
import { registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const setup = (legend: unknown, answer: unknown = null) =>
  registerFeature(
    registerSemanticTokens,
    { semanticTokensProvider: { full: true, legend } },
    { 'textDocument/semanticTokens/full': answer }
  );
const legend = { tokenModifiers: [], tokenTypes: ['class'] };

// Why: Monaco wipes the colouring on an empty answer and keeps it on an error whose message says "busy".
test('no answer and malformed tokens count as busy, so the colours stay', async () => {
  for (const answer of [null, {}, { data: ['3'] }, { data: [1, 2, 3] }]) {
    const { provider, model } = setup(legend, answer);
    await assert.rejects(
      provider('registerDocumentSemanticTokensProvider').provideDocumentSemanticTokens(
        model,
        null,
        token
      ),
      /busy/u,
      JSON.stringify(answer)
    );
  }
});

test('a server whose legend cannot be read colours nothing', () => {
  assert.equal(setup({ tokenTypes: ['class'] }).registrations.length, 0);
  assert.equal(setup(legend).registrations.length, 1);
});
