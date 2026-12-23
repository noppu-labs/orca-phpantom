import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  hasText,
  isAbsent,
  isListOf,
  isNumber,
  isString,
  optional,
} from '../../../../../editor/src/modules/language/lsp/checks.ts';

test('null in an optional field means absent, as leaving it out does; false, 0 and the empty text are there', () => {
  for (const absent of [null, undefined]) {
    assert.equal(isAbsent(absent), true);
    assert.equal(optional(absent, isString), true);
  }
  for (const there of [false, 0]) {
    assert.equal(isAbsent(there), false);
    assert.equal(optional(there, isString), false);
  }
  assert.equal(optional('', isString), true);
});

test('a list passes when every entry does', () => {
  assert.equal(isListOf([], isString), true);
  assert.equal(isListOf(['a', 'b'], isString), true);
  assert.equal(isListOf(['a', 1], isString), false);
  for (const odd of [null, 'ab', { length: 0 }]) assert.equal(isListOf(odd, isString), false);
});

test('a number is a finite one', () => {
  assert.equal(isNumber(0), true);
  for (const odd of ['1', Number.NaN, Number.POSITIVE_INFINITY, null]) {
    assert.equal(isNumber(odd), false, String(odd));
  }
});

test('an optional text says something when it is there and not empty', () => {
  assert.equal(hasText('a'), true);
  for (const nothing of ['', null, undefined]) assert.equal(hasText(nothing), false);
});
