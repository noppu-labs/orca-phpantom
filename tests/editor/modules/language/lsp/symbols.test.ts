// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { outlineSymbols } from '../../../../../editor/src/modules/language/lsp/symbols.ts';
import { toDocumentSymbols } from '../../../../../editor/src/modules/language/outline/convert.ts';
import { MAX_OUTLINE_DEPTH } from '../../../../../src/constants/outline.ts';
import { cutOutline } from '../../../../../src/services/outline-cut.ts';

const outlineRange = { start: { line: 0, character: 0 }, end: { line: 4, character: 1 } };

const documentSymbol = (name: string, children?: unknown[]) => ({
  name,
  kind: 5,
  range: outlineRange,
  selectionRange: outlineRange,
  ...(children ? { children } : {}),
});

test('outlineSymbols takes a tree of document symbols and a flat list of symbol information', () => {
  const tree = [documentSymbol('A', [documentSymbol('m')])];
  assert.deepEqual(outlineSymbols(tree), tree);
  const flat = [{ name: 'f', kind: 12, location: { uri: 'file:///a', range: outlineRange } }];
  assert.deepEqual(outlineSymbols(flat), [
    { name: 'f', kind: 12, location: { range: outlineRange } },
  ]);
  assert.deepEqual(outlineSymbols([]), []);
});

test('outlineSymbols refuses what is not a list', () => {
  for (const value of [null, undefined, 'x', 3, {}, { name: 'A' }]) {
    assert.equal(outlineSymbols(value), null);
  }
});

test('outlineSymbols drops a malformed symbol with its children and keeps the rest', () => {
  const broken = [
    null,
    'x',
    { kind: 5, range: outlineRange, selectionRange: outlineRange },
    { name: 7, kind: 5, range: outlineRange, selectionRange: outlineRange },
    { name: 'k', kind: '5', range: outlineRange, selectionRange: outlineRange },
    { name: 'noRanges', kind: 5 },
    { name: 'half', kind: 5, range: outlineRange },
    { name: 'badRange', kind: 5, range: { start: 1, end: 2 }, selectionRange: outlineRange },
    { name: 'badLocation', kind: 5, location: {} },
    { ...documentSymbol('parent'), children: [{ name: 'bad' }] },
    { ...documentSymbol('badKids'), children: 'none' },
  ];
  const survivors = outlineSymbols([documentSymbol('first'), ...broken, documentSymbol('last')]);
  assert.deepEqual(
    survivors?.map((symbol) => symbol.name),
    ['first', 'parent', 'badKids', 'last']
  );
  assert.deepEqual(survivors?.[1].children, []);
  assert.equal(survivors?.[2].children, undefined);
});

test('outlineSymbols keeps only the fields it checked', () => {
  const [symbol] = outlineSymbols([
    { ...documentSymbol('A'), detail: 4, containerName: 'c', extra: { deep: true } },
  ]) ?? [{ name: '', kind: 0 }];
  assert.equal(symbol.detail, undefined);
  assert.equal(symbol.containerName, 'c');
  assert.equal('extra' in symbol, false);
});

test('outlineSymbols cuts a tree nested deeper than an outline can be, without recursing', () => {
  let deep: unknown = documentSymbol('leaf');
  for (let i = 0; i < 100_000; i += 1) deep = documentSymbol(`n${i}`, [deep]);
  const symbols = outlineSymbols([deep]);
  let depth = 0;
  for (let node = symbols?.[0]; node; node = node.children?.[0]) depth += 1;
  assert.equal(depth, MAX_OUTLINE_DEPTH);
  // What was cut is still valid to convert and to walk.
  assert.equal(toDocumentSymbols(symbols)[0].name, 'n99999');
});

test('outlineSymbols drops a symbol whose range has a negative, fractional or infinite position', () => {
  const at = (line: number) => ({ start: { line, character: 0 }, end: { line: 4, character: 1 } });
  const odd = [-3e8, 1.5, Number.NEGATIVE_INFINITY].flatMap((line) => [
    { name: `range ${line}`, kind: 5, range: at(line), selectionRange: outlineRange },
    { name: `location ${line}`, kind: 12, location: { range: at(line) } },
  ]);
  const survivors = outlineSymbols([...odd, documentSymbol('good')]);
  assert.deepEqual(
    survivors?.map((symbol) => symbol.name),
    ['good']
  );
});

test('outlineSymbols copies the ranges it keeps', () => {
  const answer = documentSymbol('A');
  const [symbol] = outlineSymbols([answer]) ?? [];
  assert.deepEqual(symbol?.range, outlineRange);
  assert.notEqual(symbol?.range, answer.range);
  assert.notEqual(symbol?.range?.start, answer.range.start);
  assert.notEqual(symbol?.selectionRange, answer.selectionRange);
});

test('an outline cut by the worker passes the editor check whole', () => {
  let chain: unknown = documentSymbol('leaf');
  for (let i = 0; i < MAX_OUTLINE_DEPTH + 4; i += 1) chain = documentSymbol(`n${i}`, [chain]);
  const unbounded = { bytes: Number.MAX_SAFE_INTEGER, objects: Number.MAX_SAFE_INTEGER };
  const { kept } = cutOutline([chain], { bytes: 0, objects: 0 }, unbounded);
  const symbols = outlineSymbols(kept);
  let depth = 0;
  for (let node = symbols?.[0]; node; node = node.children?.[0]) depth += 1;
  assert.equal(depth, MAX_OUTLINE_DEPTH);
  assert.deepEqual(symbols, kept);
});
