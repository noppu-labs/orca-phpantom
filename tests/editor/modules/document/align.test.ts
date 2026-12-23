import { assert, test } from 'orca/testing';

import { alignToBase, NEW_LINE } from '../../../../editor/src/modules/document/align.ts';

const align = (base: string, side: string): number[] => alignToBase(base.split(''), side.split(''));

test('names the base line each line comes from', () => {
  assert.deepEqual(align('abc', 'abc'), [0, 1, 2]);
  assert.deepEqual(align('abc', 'abXc'), [0, 1, NEW_LINE, 2]);
  assert.deepEqual(align('abc', 'ac'), [0, 2]);
});
test('sees a replaced line among equal lines where it is', () => {
  assert.deepEqual(align('pppp', 'Xppp'), [NEW_LINE, 1, 2, 3]);
  assert.deepEqual(align('pppp', 'ppXp'), [0, 1, NEW_LINE, 3]);
  assert.deepEqual(align('pppppp', 'XppppY'), [NEW_LINE, 1, 2, 3, 4, NEW_LINE]);
});
test('keeps the most lines when two readings take as many edits', () => {
  assert.deepEqual(align('ab', 'bX'), [1, NEW_LINE]);
});
test('puts added lines after the equal lines they repeat', () => {
  assert.deepEqual(align('r}', 'r}fr}'), [0, 1, NEW_LINE, NEW_LINE, NEW_LINE]);
  assert.deepEqual(align('r}fr}', 'r}'), [0, 1]);
});
test('takes an empty text on either side', () => {
  assert.deepEqual(align('', 'ab'), [NEW_LINE, NEW_LINE]);
  assert.deepEqual(align('ab', ''), []);
});
