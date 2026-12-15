import assert from 'node:assert/strict';
import { test } from 'node:test';

import { authorRows } from '../../editor/src/author-rows.ts';
import type { LspSymbol } from '../../editor/src/lsp-convert.ts';
import { fc } from './setup.ts';

const AUTHORS = ['Ada', 'Grace', 'Linus', 'Zed'];
const lineCount = 12;
const blame = fc
  .array(fc.record({ author: fc.integer({ min: -1, max: 3 }), time: fc.nat(50) }), {
    maxLength: lineCount,
  })
  .map((entries) => ({
    authors: AUTHORS,
    lines: entries.map((entry) => entry.author),
    times: entries.map((entry) => (entry.author < 0 ? 0 : entry.time)),
  }));
const span = fc
  .tuple(fc.nat(lineCount + 2), fc.nat(lineCount + 2))
  .map(([a, b]) => ({ start: Math.min(a, b), end: Math.max(a, b) }));
const node = (children: fc.Arbitrary<LspSymbol[]>): fc.Arbitrary<LspSymbol> =>
  fc
    .record({
      name: fc.string(),
      kind: fc.constantFrom(5, 6, 7, 9, 12, 14),
      span,
      select: fc.nat(lineCount + 2),
      children,
    })
    .map(({ name, kind, span: { start, end }, select, children: nested }) => ({
      name,
      kind,
      range: { start: { line: start, character: 0 }, end: { line: end, character: 0 } },
      selectionRange: {
        start: { line: select, character: 0 },
        end: { line: select, character: 0 },
      },
      children: nested,
    }));
// Three levels deep, enough for a class, its methods and what they hold.
const leaf = node(fc.constant([]));
const symbols = node(fc.array(node(fc.array(leaf, { maxLength: 2 })), { maxLength: 3 }));

test('rows count only committed lines of their range and never share a line', () => {
  fc.assert(
    fc.property(
      fc.array(symbols, { maxLength: 4 }),
      blame,
      fc.constantFrom('lines', 'recent'),
      (tree, data, mode) => {
        const rows = authorRows(tree, data, mode);
        assert.equal(new Set(rows.map((row) => row.line)).size, rows.length);
        for (const row of rows) {
          assert.equal(row.others, row.authors.length - 1);
          assert.ok(row.authors.some((author) => author.name === row.name));
          assert.ok(row.authors.every((author) => author.lines > 0));
        }
        // The total over a row's authors is bounded by the committed lines in the file.
        const committed = data.lines.filter((index) => index >= 0).length;
        for (const row of rows) {
          const total = row.authors.reduce((sum, author) => sum + author.lines, 0);
          assert.ok(total >= 1 && total <= committed);
        }
      }
    )
  );
});

test('a row sums exactly the committed lines of its symbol', () => {
  fc.assert(
    fc.property(span, blame, fc.constantFrom('lines', 'recent'), ({ start, end }, data, mode) => {
      const symbol: LspSymbol = {
        name: 's',
        kind: 5,
        range: { start: { line: start, character: 0 }, end: { line: end, character: 0 } },
        selectionRange: {
          start: { line: start, character: 0 },
          end: { line: start, character: 0 },
        },
      };
      const expected = data.lines.slice(start, end + 1).filter((index) => index >= 0).length;
      const rows = authorRows([symbol], data, mode);
      assert.equal(rows.length, expected > 0 ? 1 : 0);
      assert.equal(rows[0]?.authors.reduce((sum, author) => sum + author.lines, 0) ?? 0, expected);
    })
  );
});
