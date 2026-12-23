import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerNavigation } from '../../../../../editor/src/modules/language/navigation/provider.ts';
import { position, registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const setup = (capabilities: Record<string, unknown>, answers: Record<string, unknown> = {}) =>
  registerFeature(
    (feature) => registerNavigation(feature, async (places) => places),
    capabilities,
    answers
  );

test('going to a definition that found nothing shows no note about cut results', async () => {
  const { provider, model } = setup(
    { definitionProvider: true },
    { 'textDocument/definition': [] }
  );
  assert.deepEqual(
    await provider('registerDefinitionProvider').provideDefinition(model, position, token),
    []
  );
});

test('a search for references includes the declaration only when Monaco asks for it', async () => {
  const { asked, provider, model } = setup({ referencesProvider: true });
  for (const includeDeclaration of [true, false]) {
    await provider('registerReferenceProvider').provideReferences(
      model,
      position,
      { includeDeclaration },
      token
    );
  }
  assert.deepEqual(
    asked.map(({ params }) => params.context),
    [{ includeDeclaration: true }, { includeDeclaration: false }]
  );
});
