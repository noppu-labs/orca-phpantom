// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  completionDetails,
  completionKindName,
  completionTriggers,
  parseCompletion,
  parseCompletionDetails,
  toCompletionLabel,
} from '../../../../../editor/src/modules/language/completion/convert.ts';

test('completionKindName covers the LSP kinds and falls back to Text', () => {
  assert.equal(completionKindName(3), 'Function');
  assert.equal(completionKindName(22), 'Struct');
  assert.equal(completionKindName(99), 'Text');
  assert.equal(completionKindName(undefined), 'Text');
});

// Why: a TypeScript server only says which import goes with a suggestion when asked to resolve it.
test('what a server resolves for a completion item is turned into what Monaco applies when it is picked', () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  const resolved = {
    detail: 'class Money',
    documentation: { kind: 'markdown', value: 'An amount.' },
    additionalTextEdits: [{ range, newText: "import { Money } from './money'\n" }],
  };
  assert.deepEqual(completionDetails(resolved), {
    detail: 'class Money',
    documentation: { value: 'An amount.' },
    additionalTextEdits: [
      {
        range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
        text: "import { Money } from './money'\n",
      },
    ],
  });
});

test('a resolved item that adds nothing adds nothing, so what the list already showed stays', () => {
  assert.deepEqual(completionDetails({}), {});
  assert.deepEqual(completionDetails({ additionalTextEdits: [], documentation: '' }), {});
});

test('completion labels carry PHPantom label details', () => {
  assert.deepEqual(
    toCompletionLabel({
      label: 'greet($who)',
      labelDetails: { detail: ': string', description: 'User' },
    }),
    { label: 'greet($who)', detail: ': string', description: 'User' }
  );
  assert.equal(toCompletionLabel({ label: 'name' }), 'name');
});

// Why: PHPantom 1.1.0 offers no trigger for a Twig member or filter, and answers null in HTML text, so the two extra characters open nothing there.
test('Twig also asks for completion after a dot and a bar; PHP and Blade ask only where the server says', () => {
  const offered = ['$', '>', "'"];
  assert.deepEqual(completionTriggers('twig', offered), ['$', '>', "'", '.', '|']);
  assert.deepEqual(completionTriggers('twig', ['.', '$']), ['.', '$', '|']);
  assert.deepEqual(completionTriggers('twig', undefined), ['.', '|']);
  assert.deepEqual(completionTriggers('php', offered), offered);
  assert.deepEqual(completionTriggers('blade', offered), offered);
  assert.equal(completionTriggers('php', undefined), undefined);
});

test('parseCompletion reads a list or a CompletionList', () => {
  const item = { label: 'a' };
  assert.deepEqual(parseCompletion([item]), { incomplete: false, items: [item] });
  assert.deepEqual(parseCompletion({ isIncomplete: true, items: [item] }), {
    incomplete: true,
    items: [item],
  });
  assert.deepEqual(parseCompletion({ items: [] }), { incomplete: false, items: [] });
  // The same object, not a copy: resolving sends the server back exactly what it sent.
  assert.equal(parseCompletion([item])?.items[0], item);
});

test('an answer without a list of items is no completion', () => {
  for (const odd of [null, undefined, true, 'abc', 3, {}]) {
    assert.equal(parseCompletion(odd), null);
  }
  for (const items of [null, 'abc', {}, 0]) assert.equal(parseCompletion({ items }), null);
});

const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };

test('one malformed item is left out and the rest stay, in order', () => {
  const first = { label: 'first', textEdit: { newText: 'x', range } };
  const last = { label: 'last', textEdit: { insert: range, newText: 'x', replace: range } };
  for (const broken of [
    null,
    'a',
    {},
    { label: 7 },
    { label: 'a', detail: 7 },
    { label: 'a', documentation: 7 },
    { label: 'a', labelDetails: 'x' },
    { label: 'a', labelDetails: { detail: 7 } },
    { label: 'a', labelDetails: { description: 7 } },
    { label: 'a', insertText: 7 },
    { label: 'a', filterText: 7 },
    { label: 'a', sortText: 7 },
    { label: 'a', kind: '7' },
    { label: 'a', insertTextFormat: '2' },
    { label: 'a', commitCharacters: '.' },
    { label: 'a', commitCharacters: [7] },
    { label: 'a', tags: 1 },
    { label: 'a', textEdit: { newText: 'x' } },
    { label: 'a', textEdit: { range } },
    { label: 'a', textEdit: { insert: range, newText: 'x' } },
    { label: 'a', textEdit: { newText: 'x', replace: range } },
    { label: 'a', textEdit: { insert: range, newText: 'x', range: {}, replace: range } },
    { label: 'a', textEdit: { insert: range, newText: 'x', range: 0, replace: range } },
  ]) {
    assert.deepEqual(
      parseCompletion([first, broken, last])?.items,
      [first, last],
      JSON.stringify(broken)
    );
  }
});

// Why: picked without its import, the suggestion would leave a name the file cannot resolve.
test('an item whose import cannot be read is left out', () => {
  const additionalTextEdits = [{ newText: 'use A;', range }, { newText: 'use C;' }];
  assert.deepEqual(parseCompletion([{ additionalTextEdits, label: 'B' }])?.items, []);
});

test('null optional fields keep the item', () => {
  const item = {
    additionalTextEdits: null,
    commitCharacters: null,
    deprecated: null,
    detail: null,
    documentation: null,
    filterText: null,
    insertText: null,
    insertTextFormat: null,
    kind: null,
    label: 'a',
    labelDetails: null,
    preselect: null,
    sortText: null,
    tags: null,
    textEdit: null,
  };
  assert.equal(parseCompletion([item])?.items[0], item);
  const details = { additionalTextEdits: null, detail: null, documentation: null };
  assert.equal(parseCompletionDetails(details), details);
  assert.deepEqual(completionDetails(details), {});
  assert.equal(toCompletionLabel(item), 'a');
});

test('completion details with a malformed part are none', () => {
  for (const odd of [null, undefined, true, 'abc', 3, [], [{ detail: 'x' }]]) {
    assert.equal(parseCompletionDetails(odd), null);
  }
  for (const broken of [
    { detail: 7 },
    { documentation: 7 },
    { additionalTextEdits: {} },
    { additionalTextEdits: [{ newText: 'x' }] },
  ]) {
    assert.equal(parseCompletionDetails(broken), null, JSON.stringify(broken));
  }
});

test('completionKindName falls back to Text for 0 and undefined', () => {
  assert.equal(completionKindName(0), 'Text');
  assert.equal(completionKindName(undefined), 'Text');
});

test('completionDetails leaves out an empty detail and an empty or missing list of extra edits', () => {
  assert.deepEqual(completionDetails({ detail: '' }), {});
  assert.deepEqual(completionDetails({ additionalTextEdits: [] }), {});
  assert.deepEqual(completionDetails({ detail: '', additionalTextEdits: [] }), {});
});

test('a completion label with empty or missing details is the bare label', () => {
  assert.equal(toCompletionLabel({ label: 'a' }), 'a');
  assert.equal(toCompletionLabel({ label: 'a', labelDetails: {} }), 'a');
  assert.equal(
    toCompletionLabel({ label: 'a', labelDetails: { detail: '', description: '' } }),
    'a'
  );
  assert.deepEqual(
    toCompletionLabel({ label: 'a', labelDetails: { detail: '', description: 'C' } }),
    {
      label: 'a',
      description: 'C',
    }
  );
  assert.deepEqual(
    toCompletionLabel({ label: 'a', labelDetails: { detail: '()', description: '' } }),
    {
      label: 'a',
      detail: '()',
    }
  );
});
