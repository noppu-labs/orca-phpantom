// oxlint-disable-next-line eslint/max-classes-per-file -- the fake Monaco needs its own Range and Emitter classes, which the providers construct with new
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LspBridge } from '../../../../editor/src/modules/bridge/bridge.ts';
import { registerEditingProviders } from '../../../../editor/src/modules/language/editing.ts';
import { outlineCutNote } from '../../../../editor/src/modules/language/outline/outline-note.ts';
import { registerReadingProviders } from '../../../../editor/src/modules/language/reading.ts';
import type { EditorContext } from '../../../../editor/src/platform/monaco/editor-context.ts';
import { withNotes } from '../../../helpers/notes.ts';

// A Monaco that records each provider registered, and a bridge that answers each method from a table.
// Pins which values of a capability or an answer each provider takes as "there", so the condition rewrite keeps it.

const disposable = { dispose: () => {} };

function fakeContext(language = 'php') {
  const registrations: { name: string; provider: any }[] = [];
  const languages = new Proxy(
    {
      CompletionItemKind: new Proxy({}, { get: (_target, key) => String(key) }),
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
      CompletionItemTag: { Deprecated: 1 },
      CodeActionTriggerType: { Invoke: 1, Auto: 2 },
    },
    {
      get(target, key) {
        if (typeof key === 'string' && key.startsWith('register')) {
          return (_language: string, provider: unknown) => {
            registrations.push({ name: key, provider });
            return disposable;
          };
        }
        return Reflect.get(target, key);
      },
    }
  );
  class Range {
    public constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number
    ) {}
  }
  class Emitter {
    public event = () => disposable;
    public fire() {
      // The providers under test never listen to their own events.
    }
    public dispose() {
      // Nothing to release.
    }
  }
  const monaco = {
    languages,
    Range,
    Emitter,
    Uri: { parse: (value: string) => ({ toString: () => value }) },
    editor: {
      getModel: () => null,
      createModel: () => disposable,
      onDidCreateEditor: () => disposable,
      EditorOption: { readOnly: 0 },
    },
  };
  const model = {
    getLanguageId: () => language,
    uri: { toString: () => 'inmemory://model/1' },
    getVersionId: () => 1,
    getValueInRange: () => 'name',
    getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
  };
  const ctx = {
    monaco,
    model,
    editor: { getOption: () => false },
    docId: 'd1',
    language,
  } as unknown as EditorContext;
  const provider = (name: string): any => {
    const found = registrations.find((registration) => registration.name === name);
    assert.ok(found, `${name} was not registered`);
    return found.provider;
  };
  return { ctx, model, registrations, provider };
}

function fakeBridge(answers: Record<string, unknown> = {}, truncated = 0) {
  const asked: { method: string; params: any }[] = [];
  const answer = (method: string): unknown => (method in answers ? answers[method] : null);
  const bridge = {
    status: { state: 'ready', uri: 'file:///w/A.php', session: 's', capabilities: {} },
    ask: async (method: string, params: object) => {
      asked.push({ method, params });
      return answer(method);
    },
    askDetailed: async (method: string, params: object) => {
      asked.push({ method, params });
      return { result: answer(method), truncated };
    },
    peek: async () => null,
    onRefresh: () => disposable,
  };
  return { bridge: bridge as unknown as LspBridge, asked, answers };
}

const token = { isCancellationRequested: false, onCancellationRequested: () => disposable };
const position = { lineNumber: 1, column: 1 };
const FALSY = [undefined, false, null, 0, '', Number.NaN];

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
  registerEditingProviders(context.ctx, bridge, capabilities);
  registerReadingProviders(context.ctx, bridge, capabilities, outlineCutNote());
  return { ...context, asked };
}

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

test('a falsy rename answer renames nothing', async () => {
  for (const value of FALSY) {
    const { provider, model } = registerAll(
      { renameProvider: true },
      { 'textDocument/rename': value }
    );
    assert.equal(
      await provider('registerRenameProvider').provideRenameEdits(model, position, 'x', token),
      null,
      String(value)
    );
  }
});

test('a falsy prepareRename answer rejects; a falsy defaultBehavior is read as a range', async () => {
  for (const value of FALSY) {
    const { provider, model } = registerAll(
      { renameProvider: { prepareProvider: true } },
      { 'textDocument/prepareRename': value }
    );
    const answer = await provider('registerRenameProvider').resolveRenameLocation(
      model,
      position,
      token
    );
    assert.equal(answer.rejectReason, "This can't be renamed.", String(value));
  }
  for (const value of FALSY) {
    const { provider, model } = registerAll(
      { renameProvider: { prepareProvider: true } },
      { 'textDocument/prepareRename': { defaultBehavior: value } }
    );
    await assert.rejects(
      provider('registerRenameProvider').resolveRenameLocation(model, position, token),
      /no range/u,
      String(value)
    );
  }
  const { provider, model } = registerAll(
    { renameProvider: { prepareProvider: true } },
    { 'textDocument/prepareRename': { defaultBehavior: true } }
  );
  assert.equal(
    await provider('registerRenameProvider').resolveRenameLocation(model, position, token),
    null
  );
});

test('code actions leave out an empty only, kind and reason, and a false isPreferred', async () => {
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  for (const only of ['', undefined]) {
    const { provider, model, asked } = registerAll(
      { codeActionProvider: { resolveProvider: true } },
      {
        'textDocument/codeAction': [
          { title: 'a', data: 1, kind: '', isPreferred: false, disabled: { reason: '' } },
          { title: 'b', data: 1 },
        ],
      }
    );
    const list = await provider('registerCodeActionProvider').provideCodeActions(
      model,
      range,
      { trigger: 1, ...(only === undefined ? {} : { only }) },
      token
    );
    assert.equal('only' in asked[0].params.context, false, String(only));
    assert.deepEqual(list.actions, [{ title: 'a' }, { title: 'b' }]);
  }
});

test('a falsy codeAction/resolve answer leaves the action as it was', async () => {
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  for (const value of FALSY) {
    const { provider, model } = registerAll(
      { codeActionProvider: { resolveProvider: true } },
      { 'textDocument/codeAction': [{ title: 'a', data: 1 }], 'codeAction/resolve': value }
    );
    const codeActions = provider('registerCodeActionProvider');
    const list = await codeActions.provideCodeActions(model, range, { trigger: 1 }, token);
    const [action] = list.actions;
    assert.equal(await codeActions.resolveCodeAction(action, token), action, String(value));
  }
});

test('completion leaves out an empty trigger character and marks deprecated only when told', async () => {
  for (const triggerCharacter of ['', undefined]) {
    const { provider, model, asked } = registerAll(
      { completionProvider: {} },
      {
        'textDocument/completion': [
          { label: 'a', deprecated: false, tags: [] },
          { label: 'b', tags: [2] },
          { label: 'c', deprecated: true },
          { label: 'd', tags: [1] },
        ],
      }
    );
    const list = await provider('registerCompletionItemProvider').provideCompletionItems(
      model,
      position,
      { triggerKind: 0, ...(triggerCharacter === undefined ? {} : { triggerCharacter }) },
      token
    );
    assert.equal('triggerCharacter' in asked[0].params.context, false, String(triggerCharacter));
    assert.deepEqual(
      list.suggestions.map((suggestion: any) => suggestion.tags),
      [undefined, undefined, [1], [1]]
    );
  }
});

test('signature help leaves out an empty trigger character and answers null for no signatures', async () => {
  for (const result of [null, {}, { signatures: [] }]) {
    for (const triggerCharacter of ['', undefined]) {
      const { provider, model, asked } = registerAll(
        { signatureHelpProvider: {} },
        { 'textDocument/signatureHelp': result }
      );
      const help = await provider('registerSignatureHelpProvider').provideSignatureHelp(
        model,
        position,
        token,
        {
          isRetrigger: false,
          triggerKind: 1,
          ...(triggerCharacter === undefined ? {} : { triggerCharacter }),
        }
      );
      assert.equal(help, null, JSON.stringify(result));
      assert.equal('triggerCharacter' in asked[0].params.context, false);
    }
  }
});

test('going to a definition that found nothing shows no note about cut results', async () => {
  const { provider, model } = registerAll(
    { definitionProvider: true },
    { 'textDocument/definition': [] }
  );
  assert.deepEqual(
    await provider('registerDefinitionProvider').provideDefinition(model, position, token),
    []
  );
});

test('completion marks a truthy non-boolean deprecated, and not a null one', async () => {
  const { provider, model } = registerAll(
    { completionProvider: {} },
    {
      'textDocument/completion': [
        { label: 'a', deprecated: 1 },
        { label: 'b', deprecated: null },
      ],
    }
  );
  const list = await provider('registerCompletionItemProvider').provideCompletionItems(
    model,
    position,
    { triggerKind: 0 },
    token
  );
  assert.deepEqual(
    list.suggestions.map((suggestion: any) => suggestion.tags),
    [[1], undefined]
  );
});

test('a code action a server marks preferred with a truthy non-boolean is preferred', async () => {
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  const { provider, model } = registerAll(
    { codeActionProvider: { resolveProvider: true } },
    { 'textDocument/codeAction': [{ title: 'a', data: 1, isPreferred: 1 }] }
  );
  const list = await provider('registerCodeActionProvider').provideCodeActions(
    model,
    range,
    { trigger: 1 },
    token
  );
  assert.deepEqual(list.actions, [{ title: 'a', isPreferred: true }]);
});

test('the outline provider keeps the well-formed symbols and answers null for an answer that is no list', async () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } };
  const good = { name: 'A', kind: 5, range, selectionRange: range };
  for (const [answer, names] of [
    [[good, { name: 1 }], ['A']],
    [{ name: 'A' }, null],
    [null, null],
  ] as const) {
    const { provider, model } = registerAll(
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
    const { provider, model } = registerAll(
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

// PHPantom 1.1.0 answers `/**` above a declaration with one snippet item that expands into a docblock.
// Recorded from phpantom_lsp 1.1.0: what `/**` above a method, a property and a class answers, in a namespaced file.
const DOCBLOCK_METHOD = {
  label: '/** PHPDoc Block */',
  kind: 15,
  detail: 'Generate PHPDoc block',
  preselect: true,
  sortText: '0',
  filterText: '/**',
  insertTextFormat: 2,
  textEdit: {
    range: {
      start: {
        line: 4,
        character: 4,
      },
      end: {
        line: 4,
        character: 7,
      },
    },
    newText:
      // oxlint-disable-next-line eslint/no-template-curly-in-string -- LSP snippet placeholders, not a template
      '/**\n * @param array<${1:mixed}> \\$a\n *\n * @throws RuntimeException\n *\n * @return array<${2:mixed}>\n */',
  },
  additionalTextEdits: [
    {
      range: {
        start: {
          line: 2,
          character: 0,
        },
        end: {
          line: 2,
          character: 0,
        },
      },
      newText: '\nuse RuntimeException;\n',
    },
  ],
};
const DOCBLOCK_PROPERTY = {
  label: '/** PHPDoc Block */',
  kind: 15,
  detail: 'Generate PHPDoc block',
  preselect: true,
  sortText: '0',
  filterText: '/**',
  insertTextFormat: 2,
  textEdit: {
    range: {
      start: {
        line: 4,
        character: 4,
      },
      end: {
        line: 4,
        character: 7,
      },
    },
    // oxlint-disable-next-line eslint/no-template-curly-in-string -- LSP snippet placeholders, not a template
    newText: '/** @var ${1:array} */',
  },
};
const DOCBLOCK_CLASS = {
  label: '/** PHPDoc Block */',
  kind: 15,
  detail: 'Generate PHPDoc block',
  preselect: true,
  sortText: '0',
  filterText: '/**',
  insertTextFormat: 2,
  textEdit: {
    range: {
      start: {
        line: 3,
        character: 0,
      },
      end: {
        line: 3,
        character: 3,
      },
    },
    // oxlint-disable-next-line eslint/no-template-curly-in-string -- LSP snippet placeholders, not a template
    newText: '/**\n * ${1}\n */',
  },
};

test('typing /** offers what PHPantom generates as a snippet that replaces the slashes, with its import', async () => {
  for (const item of [DOCBLOCK_METHOD, DOCBLOCK_PROPERTY, DOCBLOCK_CLASS]) {
    const { provider, model } = registerAll(
      { completionProvider: { triggerCharacters: ['*'] } },
      { 'textDocument/completion': [item] }
    );
    const list = await provider('registerCompletionItemProvider').provideCompletionItems(
      model,
      position,
      { triggerKind: 1, triggerCharacter: '*' },
      token
    );
    assert.equal(list.suggestions.length, 1, item.textEdit.newText);
    const [suggestion] = list.suggestions;
    assert.equal(suggestion.label, '/** PHPDoc Block */');
    assert.equal(suggestion.insertText, item.textEdit.newText);
    assert.equal(suggestion.insertTextRules, 4, 'InsertAsSnippet');
    assert.equal(suggestion.filterText, '/**');
    assert.equal(suggestion.preselect, true);
    const { start, end } = item.textEdit.range;
    assert.deepEqual(suggestion.range, {
      startLineNumber: start.line + 1,
      startColumn: start.character + 1,
      endLineNumber: end.line + 1,
      endColumn: end.character + 1,
    });
  }
  const { provider, model } = registerAll(
    { completionProvider: { triggerCharacters: ['*'] } },
    { 'textDocument/completion': [DOCBLOCK_METHOD] }
  );
  const {
    suggestions: [method],
  } = await provider('registerCompletionItemProvider').provideCompletionItems(
    model,
    position,
    { triggerKind: 1, triggerCharacter: '*' },
    token
  );
  assert.equal(
    String(method.insertText).includes(String.raw`\$a`),
    true,
    'the escaped dollar survives'
  );
  assert.deepEqual(method.additionalTextEdits, [
    {
      range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 1 },
      text: '\nuse RuntimeException;\n',
    },
  ]);
});

// What PHPantom 1.1.0 offers as completionProvider.triggerCharacters.
const PHPANTOM_TRIGGERS = ['$', '>', ':', '@', "'", '"', '[', '\\', '/', '*'];

test('PHP and Blade register every character PHPantom completes after, the star included, so /** opens completion', () => {
  for (const language of ['php', 'blade']) {
    const { provider } = registerAll(
      { completionProvider: { triggerCharacters: PHPANTOM_TRIGGERS } },
      {},
      language
    );
    const { triggerCharacters } = provider('registerCompletionItemProvider');
    assert.ok(Array.isArray(triggerCharacters), language);
    assert.deepEqual(triggerCharacters, PHPANTOM_TRIGGERS, language);
  }
});
