import { assert, test } from 'orca/testing';

import { cutOutline, outlineDepth } from '../../../src/services/outline-cut.ts';
import { fitsIn, orcaSize } from '../../../src/utils/size.ts';

const range = { start: { line: 1, character: 0 }, end: { line: 1, character: 9 } };
const symbol = (name: string, children?: unknown[]) => ({
  name,
  kind: 6,
  range,
  selectionRange: range,
  ...(children ? { children } : {}),
});
const envelope = (total: number) => orcaSize({ result: [], truncated: total });
const names = (list: unknown[]): string[] =>
  (list as { name: string; children?: unknown[] }[]).flatMap((item) => [
    item.name,
    ...names(item.children ?? []),
  ]);

test('a list that fits is kept whole', () => {
  const list = [symbol('A', [symbol('a')]), symbol('B')];
  const cut = cutOutline(list, envelope(3), { bytes: 1e6, objects: 1e5 });
  assert.deepEqual(cut.kept, list);
  assert.equal(cut.dropped, 0);
});

test('one class with thousands of methods keeps the class and the leading methods', () => {
  const list = [
    symbol(
      'Big',
      Array.from({ length: 6000 }, (_, i) => symbol(`m${i}`))
    ),
  ];
  const limit = { bytes: 900 * 1024, objects: 9000 };
  const cut = cutOutline(list, envelope(6001), limit);
  const kept = names(cut.kept);
  assert.equal(kept[0], 'Big');
  assert.ok(kept.length > 500 && kept.length < 6001);
  assert.deepEqual(kept.slice(1), names(list).slice(1, kept.length));
  assert.equal(cut.dropped, 6001 - kept.length);
  assert.ok(fitsIn(orcaSize({ result: cut.kept, truncated: cut.dropped }), limit));
});

test('a class too large for the limit still leaves what fits before it, in document order', () => {
  const list = [symbol('First'), symbol('Second', [symbol('x'), symbol('y')]), symbol('Third')];
  const one = orcaSize(list[0]);
  const cut = cutOutline(list, envelope(5), {
    bytes: envelope(5).bytes + 4 + one.bytes + 40,
    objects: envelope(5).objects + one.objects,
  });
  assert.deepEqual(names(cut.kept), ['First']);
  assert.equal(cut.dropped, 4);
});

test('nothing fits when the limit is below the first symbol', () => {
  const cut = cutOutline([symbol('A')], envelope(1), envelope(1));
  assert.deepEqual(cut.kept, []);
  assert.equal(cut.dropped, 1);
});

test('a flat list of symbol information is cut to its leading items', () => {
  const list = Array.from({ length: 50 }, (_, i) => ({
    name: `f${i}`,
    kind: 12,
    location: { uri: 'file:///a.php', range },
  }));
  const limit = { bytes: 1e6, objects: envelope(50).objects + 10 * 5 };
  const cut = cutOutline(list, envelope(50), limit);
  assert.equal(cut.kept.length, 10);
  assert.equal(cut.dropped, 40);
});

test('a very deep tree does not overflow the stack', () => {
  let deep = symbol('leaf');
  for (let i = 0; i < 50_000; i += 1) deep = symbol(`n${i}`, [deep]);
  const cut = cutOutline([deep], envelope(50_001), { bytes: 1e6, objects: 200 });
  assert.ok(cut.dropped > 0);
});

test('levels past maxDepth are left out even when they fit', () => {
  const list = [symbol('A', [symbol('a', [symbol('x'), symbol('y')])]), symbol('B')];
  const cut = cutOutline(list, envelope(5), { bytes: 1e6, objects: 1e5 }, 2);
  assert.deepEqual(names(cut.kept), ['A', 'a', 'B']);
  assert.equal(cut.dropped, 2);
  assert.equal(outlineDepth(cut.kept), 2);
});

test('outlineDepth counts levels, and a deep chain without overflowing the stack', () => {
  assert.equal(outlineDepth([]), 0);
  assert.equal(outlineDepth([symbol('A'), symbol('B')]), 1);
  assert.equal(outlineDepth([symbol('A', [])]), 1);
  assert.equal(outlineDepth([symbol('A'), symbol('B', [symbol('b', [symbol('x')])])]), 3);
  let deep = symbol('leaf');
  for (let i = 0; i < 50_000; i += 1) deep = symbol(`n${i}`, [deep]);
  assert.equal(outlineDepth([deep]), 50_001);
});
