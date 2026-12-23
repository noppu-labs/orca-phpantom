import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerLanguageFeatures } from '../../../../editor/src/modules/language/register.ts';
import { FALSY, fakeBridge, fakeContext, position, token } from '../../../helpers/fake-monaco.ts';

const EDITING_KEYS = [
  'definitionProvider',
  'declarationProvider',
  'typeDefinitionProvider',
  'implementationProvider',
  'referencesProvider',
  'documentFormattingProvider',
  'documentRangeFormattingProvider',
  'renameProvider',
  'codeActionProvider',
];
const READING_KEYS = [
  'completionProvider',
  'hoverProvider',
  'signatureHelpProvider',
  'documentSymbolProvider',
  'semanticTokensProvider',
  'inlayHintProvider',
];

function registerAll(
  capabilities: Record<string, unknown>,
  answers: Record<string, unknown> = {},
  language = 'php',
  truncated = 0
) {
  const context = fakeContext(language);
  const { bridge, asked } = fakeBridge(answers, truncated);
  registerLanguageFeatures(context.ctx, bridge, capabilities, () => {});
  return { ...context, asked };
}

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

test('a capability that is falsy registers nothing; true or an object registers its provider', () => {
  for (const value of FALSY) {
    const capabilities = Object.fromEntries(
      [...EDITING_KEYS, ...READING_KEYS].map((key) => [key, value])
    );
    assert.deepEqual(registerAll(capabilities).registrations, [], String(value));
  }
  assert.deepEqual(registerAll({}).registrations, []);
  for (const value of [true, {}]) {
    const capabilities = Object.fromEntries(
      [...EDITING_KEYS, ...READING_KEYS].map((key) => [key, value])
    );
    const names = registerAll(capabilities).registrations.map((registration) => registration.name);
    names.sort();
    assert.deepEqual(
      names,
      [
        'registerCodeActionProvider',
        'registerCompletionItemProvider',
        'registerDeclarationProvider',
        'registerDefinitionProvider',
        'registerDocumentFormattingEditProvider',
        'registerDocumentRangeFormattingEditProvider',
        'registerDocumentSymbolProvider',
        'registerHoverProvider',
        'registerImplementationProvider',
        'registerInlayHintsProvider',
        'registerReferenceProvider',
        'registerRenameProvider',
        'registerSignatureHelpProvider',
        'registerTypeDefinitionProvider',
      ],
      JSON.stringify(value)
    );
  }
});

test('completion resolves, and semantic tokens register, only when the nested capability is truthy', () => {
  const legend = { tokenTypes: [], tokenModifiers: [] };
  for (const value of FALSY) {
    const { provider, registrations } = registerAll({
      completionProvider: { resolveProvider: value },
      semanticTokensProvider: { legend, full: value },
    });
    assert.equal(provider('registerCompletionItemProvider').resolveCompletionItem, undefined);
    assert.equal(
      registrations.some((registration) => registration.name.includes('SemanticTokens')),
      false
    );
  }
  for (const value of [true, {}]) {
    const { provider } = registerAll({
      completionProvider: { resolveProvider: value },
      semanticTokensProvider: { legend, full: value },
    });
    assert.equal(
      typeof provider('registerCompletionItemProvider').resolveCompletionItem,
      'function'
    );
    provider('registerDocumentSemanticTokensProvider');
  }
});

test('Twig registers only the providers PHPantom answers there, and adds the dot and the bar to completion', () => {
  const offered = ['$', '>'];
  const everything = {
    ...Object.fromEntries([...EDITING_KEYS, ...READING_KEYS].map((key) => [key, true])),
    completionProvider: { triggerCharacters: offered },
    semanticTokensProvider: { legend: { tokenTypes: [], tokenModifiers: [] }, full: true },
  };
  const askedFor = [
    'registerDocumentSemanticTokensProvider',
    'registerDocumentSymbolProvider',
    'registerSignatureHelpProvider',
    'registerInlayHintsProvider',
    'registerDocumentFormattingEditProvider',
    'registerDocumentRangeFormattingEditProvider',
    'registerRenameProvider',
  ];
  const always = [
    'registerCompletionItemProvider',
    'registerHoverProvider',
    'registerDefinitionProvider',
    'registerReferenceProvider',
  ];
  const php = registerAll(everything, {}, 'php');
  const phpNames = php.registrations.map((registration) => registration.name);
  for (const name of [...askedFor, ...always]) assert.ok(phpNames.includes(name), `php: ${name}`);
  assert.deepEqual(php.provider('registerCompletionItemProvider').triggerCharacters, offered);

  const twig = registerAll(everything, {}, 'twig');
  const twigNames = twig.registrations.map((registration) => registration.name);
  for (const name of askedFor) assert.ok(!twigNames.includes(name), `twig: ${name}`);
  for (const name of always) assert.ok(twigNames.includes(name), `twig: ${name}`);
  assert.deepEqual(twig.provider('registerCompletionItemProvider').triggerCharacters, [
    ...offered,
    '.',
    '|',
  ]);
});
