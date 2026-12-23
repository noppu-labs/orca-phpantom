// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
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
