import { assert, test } from 'orca/testing';

import { gutterRanges } from '../../editor/src/git-gutter.ts';

const span = (startLineNumber: number, endLineNumberExclusive: number) => ({
  startLineNumber,
  endLineNumberExclusive,
});

test('a replacement with extra lines marks the replacement blue and the additions green', () => {
  assert.deepEqual(gutterRanges({ original: span(2, 3), modified: span(2, 5) }, 6), [
    { from: 2, to: 2, kind: 'modified' },
    { from: 3, to: 4, kind: 'added' },
  ]);
});

test('a deletion anchors above the next line, or below the last remaining line', () => {
  assert.deepEqual(gutterRanges({ original: span(1, 3), modified: span(1, 1) }, 2), [
    { from: 1, to: 1, kind: 'deleted' },
  ]);
  assert.deepEqual(gutterRanges({ original: span(3, 5), modified: span(3, 3) }, 2), [
    { from: 2, to: 2, kind: 'deleted-after' },
  ]);
});

test('an insertion after the last line marks only added lines', () => {
  assert.deepEqual(gutterRanges({ original: span(3, 3), modified: span(3, 5) }, 4), [
    { from: 3, to: 4, kind: 'added' },
  ]);
});
