import assert from 'node:assert/strict';
import { test } from 'node:test';

import { showDiagnostics } from '../../../../editor/src/modules/language/diagnostics/provider.ts';
import { registerLanguageFeatures } from '../../../../editor/src/modules/language/register.ts';
import { FALSY, fakeBridge, fakeContext, position, token } from '../../../helpers/fake-monaco.ts';

// Each registers its provider when it is truthy, except that semantic tokens also need a legend and `full`.
const CAPABILITIES = [
  'codeActionProvider',
  'completionProvider',
  'declarationProvider',
  'definitionProvider',
  'documentFormattingProvider',
  'documentRangeFormattingProvider',
  'documentSymbolProvider',
  'hoverProvider',
  'implementationProvider',
  'inlayHintProvider',
  'referencesProvider',
  'renameProvider',
  'semanticTokensProvider',
  'signatureHelpProvider',
  'typeDefinitionProvider',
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

const RANGE = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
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

test('navigation, code lenses and the previews they share fail apart', async (t) => {
  const error = t.mock.method(console, 'error', () => {});
  const names = (refused: string): string[] => {
    const { ctx, registrations } = fakeContext('php', refused);
    registerLanguageFeatures(ctx, fakeBridge().bridge, EVERYTHING, () => {});
    return registrations.map(({ name }) => name);
  };
  assert.ok(names('registerCodeLensProvider').includes('registerReferenceProvider'));
  assert.ok(names('registerDefinitionProvider').includes('registerCodeLensProvider'));
  const { ctx, model, provider, registrations } = fakeContext();
  Object.assign(ctx.monaco.editor, {
    onDidCreateEditor: () => {
      throw new Error('refused');
    },
  });
  const { bridge } = fakeBridge({
    'textDocument/references': [{ range: RANGE, uri: 'file:///w/B.php' }],
  });
  registerLanguageFeatures(ctx, bridge, EVERYTHING, () => {});
  assert.equal(registrations.length, PROVIDERS.length);
  const places = await provider('registerReferenceProvider').provideReferences(
    model,
    position,
    { includeDeclaration: true },
    token
  );
  assert.equal(places.length, 1);
  assert.deepEqual(
    error.mock.calls.map(({ arguments: [message] }) => message),
    [
      'PHPantom code lenses failed to register',
      'PHPantom navigation failed to register',
      'PHPantom peek previews failed to register',
    ]
  );
});

test('a lens that lists places has previews of their files', async () => {
  const { ctx } = fakeContext();
  let open: (...values: unknown[]) => void = () => {};
  Object.assign(ctx.monaco.editor, {
    registerCommand: (_id: string, handler: typeof open) => {
      open = handler;
      return { dispose: () => {} };
    },
  });
  Object.assign(ctx.monaco, {
    CancellationTokenSource: class {
      public token = token;
    },
  });
  const { bridge } = fakeBridge();
  const uris = ['file:///w/B.php', 'file:///w/C.php'];
  const read: string[] = [];
  Object.assign(bridge, {
    peek: async (asked: string[]) => {
      read.push(...asked);
      return { files: asked.map((uri) => ({ text: '<?php', uri })) };
    },
  });
  const listed = new Promise<void>((resolve) => {
    Object.assign(ctx, {
      commandRunner: () => async () => {
        resolve();
      },
    });
  });
  Object.assign(ctx.editor, { focus: () => {} });
  registerLanguageFeatures(ctx, bridge, EVERYTHING, () => {});
  const range = { endColumn: 1, endLineNumber: 1, startColumn: 1, startLineNumber: 1 };
  open(
    {},
    position,
    uris.map((uri) => ({ range, uri })),
    0
  );
  await listed;
  assert.deepEqual(read, uris);
});

// Why: Monaco asks for every PHP model, a preview's included, and PHPantom would answer for the open file.
test('no provider answers for a model that is not the open file', async () => {
  const { asked, registrations } = registerAll({
    ...EVERYTHING,
    renameProvider: { prepareProvider: true },
  });
  const other = { getLanguageId: () => 'php', uri: { toString: () => 'file:///w/B.php' } };
  let calls = 0;
  for (const { provider } of registrations) {
    for (const [name, ask] of Object.entries<any>(provider)) {
      if (!/^provide|^resolveRenameLocation$/u.test(name)) continue;
      calls += 1;
      await ask.call(provider, other, position, token, token, token);
    }
  }
  assert.ok(calls >= PROVIDERS.length);
  assert.deepEqual(asked, []);
});

test('disposing takes every provider, the peek models and the new-editor listener away', async () => {
  const context = fakeContext();
  const uri = 'file:///w/B.php';
  const { alive, bridge } = fakeBridge({ 'textDocument/references': [{ range: RANGE, uri }] });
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
    const capabilities = Object.fromEntries(CAPABILITIES.map((key) => [key, value]));
    assert.deepEqual(registerAll(capabilities).registrations, [], String(value));
  }
  assert.deepEqual(registerAll({}).registrations, []);
  for (const value of [true, {}]) {
    const capabilities = Object.fromEntries(CAPABILITIES.map((key) => [key, value]));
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
    ...Object.fromEntries(CAPABILITIES.map((key) => [key, true])),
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

// Who asked decides what the bridge does while Orca holds calls back: a user's request waits, and a passive or background one is dropped. The bridge asks for semantic tokens, inlay hints and code lenses again later.
test('each request says who asked, and formatting may take longer', async () => {
  const { model, provider, asked } = registerAll(
    {
      ...EVERYTHING,
      codeActionProvider: { resolveProvider: true },
      codeLensProvider: { resolveProvider: true },
      completionProvider: { resolveProvider: true },
      renameProvider: { prepareProvider: true },
    },
    {
      'textDocument/codeAction': [{ data: 1, title: 'a' }],
      'textDocument/codeLens': [{ range: RANGE }],
      'textDocument/completion': [{ label: 'a' }],
      'completionItem/resolve': {},
      'textDocument/semanticTokens/full': { data: [] },
    }
  );
  const cursor = { endColumn: 1, endLineNumber: 1, startColumn: 1, startLineNumber: 1 };
  const options = { insertSpaces: true, tabSize: 4 };
  const completion = provider('registerCompletionItemProvider');
  const { suggestions } = await completion.provideCompletionItems(
    model,
    position,
    { triggerKind: 0 },
    token
  );
  await completion.resolveCompletionItem(suggestions[0], token);
  await provider('registerHoverProvider').provideHover(model, position, token);
  await provider('registerSignatureHelpProvider').provideSignatureHelp(model, position, token, {
    isRetrigger: false,
    triggerKind: 1,
  });
  await provider('registerDocumentSemanticTokensProvider').provideDocumentSemanticTokens(
    model,
    null,
    token
  );
  await provider('registerInlayHintsProvider').provideInlayHints(model, cursor, token);
  await provider('registerDocumentSymbolProvider').provideDocumentSymbols(model, token);
  const lenses = provider('registerCodeLensProvider');
  const { lenses: shown } = await lenses.provideCodeLenses(model, token);
  await lenses.resolveCodeLens(model, shown[0], token);
  await provider('registerDefinitionProvider').provideDefinition(model, position, token);
  await provider('registerDeclarationProvider').provideDeclaration(model, position, token);
  await provider('registerTypeDefinitionProvider').provideTypeDefinition(model, position, token);
  await provider('registerImplementationProvider').provideImplementation(model, position, token);
  await provider('registerReferenceProvider').provideReferences(
    model,
    position,
    { includeDeclaration: true },
    token
  );
  await provider('registerDocumentFormattingEditProvider').provideDocumentFormattingEdits(
    model,
    options,
    token
  );
  await provider('registerDocumentRangeFormattingEditProvider').provideDocumentRangeFormattingEdits(
    model,
    cursor,
    options,
    token
  );
  const rename = provider('registerRenameProvider');
  await rename.resolveRenameLocation(model, position, token);
  await rename.provideRenameEdits(model, position, 'x', token);
  const codeActions = provider('registerCodeActionProvider');
  const { actions } = await codeActions.provideCodeActions(model, cursor, { trigger: 1 }, token);
  await codeActions.resolveCodeAction(actions[0], token);
  await codeActions.provideCodeActions(model, cursor, { trigger: 2 }, token);
  assert.deepEqual(
    asked.map((request) => [request.method, request.options]),
    [
      ['textDocument/completion', { kind: 'passive' }],
      ['completionItem/resolve', { kind: 'user', silent: true }],
      ['textDocument/hover', { kind: 'passive' }],
      ['textDocument/signatureHelp', { kind: 'passive' }],
      ['textDocument/semanticTokens/full', { kind: 'background' }],
      ['textDocument/inlayHint', { kind: 'background' }],
      ['textDocument/documentSymbol', { kind: 'background' }],
      ['textDocument/codeLens', { kind: 'background' }],
      ['codeLens/resolve', { kind: 'background' }],
      ['textDocument/definition', { kind: 'user' }],
      ['textDocument/declaration', { kind: 'user' }],
      ['textDocument/typeDefinition', { kind: 'user' }],
      ['textDocument/implementation', { kind: 'user' }],
      ['textDocument/references', { kind: 'user' }],
      ['textDocument/formatting', { kind: 'user', timeoutMs: 60_000 }],
      ['textDocument/rangeFormatting', { kind: 'user', timeoutMs: 60_000 }],
      ['textDocument/prepareRename', { kind: 'user' }],
      ['textDocument/rename', { kind: 'user' }],
      ['textDocument/codeAction', { kind: 'user', silent: true }],
      ['codeAction/resolve', { kind: 'user' }],
      ['textDocument/codeAction', { kind: 'background' }],
    ]
  );
});

test('a code action request sends back the diagnostics PHPantom published for this editor', async () => {
  const context = fakeContext();
  const { asked, bridge } = fakeBridge();
  let publish: (diagnostics: unknown[]) => void = () => {};
  Object.assign(bridge, {
    onDiagnostics: (listener: typeof publish) => {
      publish = listener;
      return { dispose: () => {} };
    },
    onStatus: () => ({ dispose: () => {} }),
  });
  showDiagnostics(context.ctx, bridge);
  registerLanguageFeatures(context.ctx, bridge, EVERYTHING, () => {});
  const diagnostic = { data: { id: 7 }, message: 'Unused import', range: RANGE };
  publish([diagnostic]);
  await context
    .provider('registerCodeActionProvider')
    .provideCodeActions(
      context.model,
      { endColumn: 1, endLineNumber: 1, startColumn: 1, startLineNumber: 1 },
      { trigger: 1 },
      token
    );
  assert.equal(asked[0]?.params.context.diagnostics[0], diagnostic);
});
