// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isLspText,
  markdownValue,
  toMarkdown,
} from '../../../../../editor/src/modules/language/lsp/markdown.ts';

test('toMarkdown accepts every hover shape', () => {
  assert.deepEqual(toMarkdown('plain'), ['plain']);
  assert.deepEqual(toMarkdown({ kind: 'markdown', value: '**x**' }), ['**x**']);
  assert.deepEqual(toMarkdown({ language: 'ts', value: 'let a' }), ['```ts\nlet a\n```']);
  assert.deepEqual(toMarkdown(['a', { language: 'rs', value: 'fn' }, '']), ['a', '```rs\nfn\n```']);
  assert.deepEqual(toMarkdown({ kind: 'plaintext', value: 'a_b *c*' }), [String.raw`a\_b \*c\*`]);
  assert.deepEqual(toMarkdown(null), []);
});

test('markdownValue joins every part of the documentation and says nothing when there is none', () => {
  assert.deepEqual(markdownValue('plain'), { value: 'plain' });
  assert.deepEqual(markdownValue(['a', 'b']), { value: 'a\n\nb' });
  assert.equal(markdownValue(undefined), undefined);
  assert.equal(markdownValue(''), undefined);
});

test('isLspText takes the shapes toMarkdown reads, and no other', () => {
  for (const text of [
    'plain',
    '',
    { value: 'x' },
    { kind: 'markdown', value: 'x' },
    { kind: null, value: 'x' },
    { language: 'php', value: 'x' },
    [],
    ['a', { language: 'php', value: 'x' }],
  ]) {
    assert.equal(isLspText(text), true, JSON.stringify(text));
  }
  for (const odd of [
    null,
    undefined,
    7,
    {},
    { value: 7 },
    { kind: 1, value: 'x' },
    { language: 7, value: 'x' },
    { language: 'php', value: 7 },
    [null],
    ['a', 7],
    [['a']],
  ]) {
    assert.equal(isLspText(odd), false, JSON.stringify(odd));
  }
});
