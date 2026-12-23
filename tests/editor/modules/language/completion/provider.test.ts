import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerCompletion } from '../../../../../editor/src/modules/language/completion/provider.ts';
import { position, registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const setup = (
  capabilities: Record<string, unknown>,
  answers: Record<string, unknown> = {},
  language = 'php'
) => registerFeature(registerCompletion, capabilities, answers, language);

test('completion leaves out an empty trigger character and marks deprecated only when told', async () => {
  for (const triggerCharacter of ['', undefined]) {
    const { provider, model, asked } = setup(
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

test('completion marks a truthy non-boolean deprecated, and not a null one', async () => {
  const { provider, model } = setup(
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
    const { provider, model } = setup(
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
  const { provider, model } = setup(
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
    const { provider } = setup(
      { completionProvider: { triggerCharacters: PHPANTOM_TRIGGERS } },
      {},
      language
    );
    const { triggerCharacters } = provider('registerCompletionItemProvider');
    assert.ok(Array.isArray(triggerCharacters), language);
    assert.deepEqual(triggerCharacters, PHPANTOM_TRIGGERS, language);
  }
});

test('the item sent to resolve is the one PHPantom sent, and its import comes back with it', async () => {
  const range = { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } };
  const raw = { data: { id: 7 }, label: 'Money', unknown: { kept: true } };
  const { provider, model, asked } = setup(
    { completionProvider: { resolveProvider: true } },
    {
      'completionItem/resolve': { additionalTextEdits: [{ newText: 'use A;', range }] },
      'textDocument/completion': [raw],
    }
  );
  const completion = provider('registerCompletionItemProvider');
  const context = { triggerKind: 0 };
  const list = await completion.provideCompletionItems(model, position, context, token);
  const resolved = await completion.resolveCompletionItem(list.suggestions[0], token);
  assert.equal(asked[1]?.params, raw);
  assert.equal(resolved.additionalTextEdits[0].text, 'use A;');
});

test('a resolved item that cannot be read leaves the suggestion as it was', async () => {
  const { provider, model } = setup(
    { completionProvider: { resolveProvider: true } },
    {
      'completionItem/resolve': { additionalTextEdits: [{ newText: 'use A;' }] },
      'textDocument/completion': [{ label: 'Money' }],
    }
  );
  const completion = provider('registerCompletionItemProvider');
  const context = { triggerKind: 0 };
  const list = await completion.provideCompletionItems(model, position, context, token);
  const [suggestion] = list.suggestions;
  assert.equal(await completion.resolveCompletionItem(suggestion, token), suggestion);
});

test('a suggestion replaces the range PHPantom names, or keeps its insert and replace ranges apart', async () => {
  const at = (from: number, to: number) => ({
    start: { line: 0, character: from },
    end: { line: 0, character: to },
  });
  const shown = (from: number, to: number) => ({
    endColumn: to,
    endLineNumber: 1,
    startColumn: from,
    startLineNumber: 1,
  });
  const both = { insert: at(0, 2), newText: 'x', replace: at(0, 5) };
  const { provider, model } = setup(
    { completionProvider: {} },
    {
      'textDocument/completion': [
        { label: 'one', textEdit: { newText: 'x', range: at(0, 2) } },
        { label: 'two', textEdit: both },
        { label: 'two, and an absent range', textEdit: { ...both, range: null } },
        { label: 'broken', textEdit: { ...both, range: {} } },
      ],
    }
  );
  const { suggestions } = await provider('registerCompletionItemProvider').provideCompletionItems(
    model,
    position,
    { triggerKind: 0 },
    token
  );
  const apart = { insert: shown(1, 3), replace: shown(1, 6) };
  assert.deepEqual(
    suggestions.map((suggestion: any) => suggestion.range),
    [shown(1, 3), apart, apart]
  );
});

test('an answer that is no completion shows no suggestions, and null fields do not reach Monaco', async () => {
  for (const [answer, count] of [
    [{ items: 'abc' }, 0],
    [null, 0],
    [[{ filterText: null, insertText: null, label: 'a', sortText: null, textEdit: null }], 1],
  ] as const) {
    const { provider, model } = setup(
      { completionProvider: {} },
      { 'textDocument/completion': answer }
    );
    const { suggestions } = await provider('registerCompletionItemProvider').provideCompletionItems(
      model,
      position,
      { triggerKind: 0 },
      token
    );
    assert.equal(suggestions.length, count);
    for (const suggestion of suggestions) assert.ok(!Object.values(suggestion).includes(null));
  }
});
