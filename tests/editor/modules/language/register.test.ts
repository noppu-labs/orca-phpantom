import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerLanguageFeatures } from '../../../../editor/src/modules/language/register.ts';
import { fakeBridge, fakeContext, position, token } from '../../../helpers/fake-monaco.ts';

const EVERYTHING = {
  codeActionProvider: true,
  codeLensProvider: true,
  completionProvider: true,
  declarationProvider: true,
  definitionProvider: true,
  documentFormattingProvider: true,
  documentRangeFormattingProvider: true,
  documentSymbolProvider: true,
  hoverProvider: true,
  implementationProvider: true,
  inlayHintProvider: true,
  referencesProvider: true,
  renameProvider: true,
  semanticTokensProvider: { full: true, legend: { tokenModifiers: [], tokenTypes: [] } },
  signatureHelpProvider: true,
  typeDefinitionProvider: true,
};
const PROVIDERS = [
  'registerCodeActionProvider',
  'registerCodeLensProvider',
  'registerCompletionItemProvider',
  'registerDeclarationProvider',
  'registerDefinitionProvider',
  'registerDocumentFormattingEditProvider',
  'registerDocumentRangeFormattingEditProvider',
  'registerDocumentSemanticTokensProvider',
  'registerDocumentSymbolProvider',
  'registerHoverProvider',
  'registerImplementationProvider',
  'registerInlayHintsProvider',
  'registerReferenceProvider',
  'registerRenameProvider',
  'registerSignatureHelpProvider',
  'registerTypeDefinitionProvider',
];

test('a feature that fails to register leaves the others working', (t) => {
  const error = t.mock.method(console, 'error', () => {});
  const { alive, ctx, registrations } = fakeContext('php', 'registerHoverProvider');
  registerLanguageFeatures(ctx, fakeBridge().bridge, EVERYTHING, () => {});
  const names = registrations.map(({ name }) => name);
  names.sort();
  assert.deepEqual(
    names,
    PROVIDERS.filter((name) => name !== 'registerHoverProvider')
  );
  assert.ok(alive().includes('registerEditorOpener'));
  assert.deepEqual(
    error.mock.calls.map(({ arguments: [message] }) => message),
    ['PHPantom hover failed to register']
  );
});

test('disposing takes every provider, the peek models and the new-editor listener away', async () => {
  const context = fakeContext();
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  const uri = 'file:///w/B.php';
  const { alive, bridge } = fakeBridge({ 'textDocument/references': [{ range, uri }] });
  Object.assign(bridge, { peek: async () => ({ files: [{ text: '<?php', uri }] }) });
  const features = registerLanguageFeatures(context.ctx, bridge, EVERYTHING, () => {});
  await context
    .provider('registerReferenceProvider')
    .provideReferences(context.model, position, { includeDeclaration: true }, token);
  for (const name of [...PROVIDERS, 'createModel', 'onDidCreateEditor', 'registerEditorOpener']) {
    assert.ok(context.alive().includes(name), `${name} was never made`);
  }
  assert.equal(alive().length, 3);
  features.dispose();
  assert.deepEqual([context.alive(), alive()], [[], []]);
});
