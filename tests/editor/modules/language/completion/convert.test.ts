// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  completionDetails,
  completionItems,
  completionKindName,
  completionTriggers,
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
  assert.deepEqual(completionDetails(null), {});
  assert.deepEqual(completionDetails(undefined), {});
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

// Odd answers: the guards branch as reading the fields directly would.
test('completionItems reads a list or a CompletionList, and throws on items that are not a list', () => {
  const item = { label: 'a' };
  assert.deepEqual(completionItems([item]), [item]);
  assert.deepEqual(completionItems({ isIncomplete: true, items: [item] }), [item]);
  for (const nothing of [null, undefined, true, 'abc', 3, {}, { items: null }]) {
    assert.deepEqual(completionItems(nothing), []);
  }
  for (const broken of [{ items: 'abc' }, { items: {} }, { items: 0 }]) {
    assert.throws(() => completionItems(broken), TypeError);
  }
  // The same objects, not copies: resolving sends the server back exactly what it sent.
  const list = [item];
  assert.equal(completionItems(list), list);
});

test('completionDetails of anything but an object is nothing', () => {
  for (const odd of [true, 'abc', 3, [], [{ detail: 'x' }]]) {
    assert.deepEqual(completionDetails(odd), {});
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
