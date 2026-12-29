import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countSymbols, cutOutline, outlineDepth } from '../../src/services/outline-cut.ts';
import { fitsIn, orcaSize } from '../../src/utils/size.ts';
import { fc } from './setup.ts';

interface Node {
  id: number;
  name: string;
  children?: Node[];
}

/** A tree with unique ids in document order, so a kept symbol can be found in the original. */
const trees = fc
  .letrec<{ tree: unknown[] }>((tie) => ({
    tree: fc.array(
      fc.record(
        { name: fc.string({ maxLength: 12 }), children: tie('tree') },
        { requiredKeys: ['name'] }
      ),
      { maxLength: 4 }
    ),
  }))
  .tree.map((roots) => {
    let next = 0;
    const number = (list: unknown[]): Node[] =>
      (list as { name: string; children?: unknown[] }[]).map((item) => {
        next += 1;
        const id = next;
        return item.children
          ? { id, name: item.name, children: number(item.children) }
          : { id, name: item.name };
      });
    return number(roots);
  });

const walk = (list: Node[]): Node[] => list.flatMap((item) => [item, ...walk(item.children ?? [])]);
const ids = (list: Node[]): number[] => walk(list).map((item) => item.id);
const depthOf = (list: Node[]): number =>
  list.length === 0 ? 0 : 1 + Math.max(...list.map((item) => depthOf(item.children ?? [])));
/** The tree with every level past `depth` removed. */
const pruned = (list: Node[], depth: number): Node[] =>
  depth === 0
    ? []
    : list.map((item) => ({ ...item, children: pruned(item.children ?? [], depth - 1) }));

test('cutOutline keeps a document-order prefix that fits, with every parent of a kept child', async () => {
  await fc.assert(
    fc.property(
      trees,
      fc.nat({ max: 4096 }),
      fc.nat({ max: 80 }),
      (tree, spareBytes, spareObjects) => {
        const total = countSymbols(tree);
        const envelope = orcaSize({ result: [], truncated: total });
        const limit = {
          bytes: envelope.bytes + spareBytes,
          objects: envelope.objects + spareObjects,
        };

        const cut = cutOutline(tree, envelope, limit);
        const kept = cut.kept as Node[];

        assert.ok(fitsIn(orcaSize({ result: kept, truncated: cut.dropped }), limit));
        assert.equal(cut.dropped, total - walk(kept).length);
        // A prefix of the original walk: ids 1..n, in order, so a child is never kept without its parent.
        assert.deepEqual(ids(kept), ids(tree).slice(0, walk(kept).length));
        // The kept symbols are the originals, less the children cut away.
        const byId = new Map(walk(tree).map((item) => [item.id, item]));
        for (const item of walk(kept)) {
          assert.equal(item.name, byId.get(item.id)?.name);
        }
      }
    )
  );
});

test('cutOutline keeps everything when the limit leaves room for everything', async () => {
  await fc.assert(
    fc.property(trees, (tree) => {
      const total = countSymbols(tree);
      const envelope = orcaSize({ result: [], truncated: total });
      const whole = orcaSize({ result: tree, truncated: total });
      const cut = cutOutline(tree, envelope, whole);
      assert.equal(cut.dropped, 0);
      assert.equal(walk(cut.kept as Node[]).length, total);
    })
  );
});

test('cutOutline keeps more when the limit grows', async () => {
  await fc.assert(
    fc.property(trees, fc.nat({ max: 2048 }), fc.nat({ max: 2048 }), (tree, one, two) => {
      const total = countSymbols(tree);
      const envelope = orcaSize({ result: [], truncated: total });
      const at = (spare: number) =>
        cutOutline(tree, envelope, {
          bytes: envelope.bytes + spare,
          objects: envelope.objects + spare,
        }).dropped;
      assert.ok(at(Math.max(one, two)) <= at(Math.min(one, two)));
    })
  );
});

test('cutOutline keeps every level up to maxDepth and none deeper', async () => {
  await fc.assert(
    fc.property(trees, fc.integer({ min: 1, max: 4 }), (tree, maxDepth) => {
      const total = countSymbols(tree);
      const envelope = orcaSize({ result: [], truncated: total });
      const whole = orcaSize({ result: tree, truncated: total });
      const cut = cutOutline(tree, envelope, whole, maxDepth);
      const kept = cut.kept as Node[];
      assert.equal(outlineDepth(tree), depthOf(tree));
      assert.ok(outlineDepth(kept) <= maxDepth);
      assert.deepEqual(ids(kept), ids(pruned(tree, maxDepth)));
      assert.equal(cut.dropped, total - walk(kept).length);
    })
  );
});
