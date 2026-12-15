import { assert, test } from 'orca/testing';

import { authorRows, rowLabel, rowTooltip } from '../../editor/src/author-rows.ts';
import type { LspSymbol } from '../../editor/src/lsp-convert.ts';

const range = (start: number, end: number) => ({
  start: { line: start, character: 0 },
  end: { line: end, character: 0 },
});
const symbol = (
  name: string,
  kind: number,
  start: number,
  end: number,
  children?: LspSymbol[]
) => ({
  name,
  kind,
  range: range(start, end),
  selectionRange: range(start, start),
  ...(children ? { children } : {}),
});
const AUTHORS = ['Ada Example', 'Grace Sample', 'Linus Test'];

test('most lines wins and others are counted', () => {
  const blame = { authors: AUTHORS, lines: [0, 1, 1, 1, 2], times: [5, 6, 7, 8, 9] };
  const [row] = authorRows([symbol('A', 5, 0, 4)], blame, 'lines');
  assert.equal(row?.name, 'Grace Sample');
  assert.equal(row?.others, 2);
  assert.equal(row?.line, 1);
  assert.deepEqual(row?.authors, [
    { name: 'Grace Sample', lines: 3 },
    { name: 'Linus Test', lines: 1 },
    { name: 'Ada Example', lines: 1 },
  ]);
});

test('recent picks the newest committed line', () => {
  const blame = { authors: AUTHORS, lines: [0, 1, 1, 1, 2], times: [5, 6, 7, 8, 9] };
  const [row] = authorRows([symbol('A', 5, 0, 4)], blame, 'recent');
  assert.equal(row?.name, 'Linus Test');
  assert.equal(row?.authors[0]?.name, 'Grace Sample');
});

test('uncommitted lines never count', () => {
  const blame = { authors: AUTHORS, lines: [0, 0, -1, -1, -1], times: [5, 5, 0, 0, 0] };
  const rows = authorRows([symbol('A', 5, 0, 4, [symbol('m', 6, 2, 4)])], blame, 'lines');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.name, 'Ada Example');
  assert.equal(rows[0]?.others, 0);
  assert.deepEqual(rows[0]?.authors, [{ name: 'Ada Example', lines: 2 }]);
});

test('ties break on newest line then name', () => {
  const newest = { authors: AUTHORS, lines: [1, 0], times: [9, 4] };
  assert.equal(authorRows([symbol('A', 5, 0, 1)], newest, 'lines')[0]?.name, 'Grace Sample');
  const same = { authors: AUTHORS, lines: [1, 0], times: [4, 4] };
  assert.equal(authorRows([symbol('A', 5, 0, 1)], same, 'lines')[0]?.name, 'Ada Example');
  assert.equal(authorRows([symbol('A', 5, 0, 1)], same, 'recent')[0]?.name, 'Ada Example');
});

test('nested methods each get a row', () => {
  const blame = { authors: AUTHORS, lines: [0, 0, 0, 1, 2, 2], times: [1, 1, 1, 2, 3, 3] };
  const rows = authorRows(
    [symbol('A', 5, 0, 5, [symbol('x', 9, 1, 2), symbol('y', 6, 3, 5)])],
    blame,
    'lines'
  );
  assert.deepEqual(
    rows.map((row) => [row.line, row.name]),
    [
      [1, 'Ada Example'],
      [2, 'Ada Example'],
      [4, 'Linus Test'],
    ]
  );
});

test('properties and constants get no row', () => {
  const blame = { authors: AUTHORS, lines: [0, 0], times: [1, 1] };
  const rows = authorRows([symbol('p', 7, 0, 0), symbol('c', 14, 1, 1)], blame, 'lines');
  assert.deepEqual(rows, []);
});

test('a location symbol, clamping and the first symbol on a line', () => {
  const blame = { authors: AUTHORS, lines: [0, 0], times: [1, 1] };
  const flat = { name: 'f', kind: 12, location: { range: range(0, 9) } };
  assert.equal(authorRows([flat], blame, 'lines')[0]?.authors[0]?.lines, 2);
  assert.deepEqual(authorRows([symbol('late', 12, 5, 6)], blame, 'lines'), []);
  const twice = authorRows([symbol('a', 12, 0, 1), symbol('b', 12, 0, 0)], blame, 'lines');
  assert.equal(twice.length, 1);
});

test('rowLabel and rowTooltip copy', () => {
  const row = {
    line: 1,
    name: 'Ada Example',
    others: 1,
    authors: [
      { name: 'Ada Example', lines: 3 },
      { name: 'Grace Sample', lines: 1 },
    ],
  };
  assert.equal(rowLabel(row), 'Ada Example +1');
  assert.equal(rowLabel({ ...row, others: 0 }), 'Ada Example');
  assert.equal(rowTooltip(row), 'Ada Example: 3 lines\nGrace Sample: 1 line');
});
