import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeText } from '../../editor/src/modules/document/merge.ts';
import { fc } from './setup.ts';

type Kind = 'replace' | 'insert';

const edited = (line: string, text: string, kind: Kind): string[] =>
  kind === 'replace' ? [text] : [line, text];

const apply = (base: string[], edits: Map<number, string>, kind: Kind): string =>
  base
    .flatMap((line, at) => {
      const text = edits.get(at);
      return text === undefined ? [line] : edited(line, text, kind);
    })
    .join('');

// Few distinct lines, as braces and blank lines are in code, so most of them repeat.
const repeated = fc.array(fc.constantFrom('}\n', '\n', 'a\n'), { maxLength: 24, minLength: 4 });

// Which side edits each second line, if either: edits on neighbouring lines can be a conflict, so none are made.
const sides = fc.array(fc.constantFrom('mine', 'outside', 'neither'), {
  maxLength: 12,
  minLength: 12,
});
const kind = fc.constantFrom<Kind>('replace', 'insert');

test('mergeText keeps each edit once, and nothing else, among repeated lines', async () => {
  await fc.assert(
    fc.property(repeated, sides, kind, kind, (base, owners, mineKind, outsideKind) => {
      const mine = new Map<number, string>();
      const outside = new Map<number, string>();
      for (const [index, owner] of owners.entries()) {
        const at = index * 2;
        if (at < base.length && owner === 'mine') mine.set(at, `mine ${at}\n`);
        if (at < base.length && owner === 'outside') outside.set(at, `outside ${at}\n`);
      }
      const expected = base
        .flatMap((line, at) => {
          const [own, ownKind] = mine.has(at) ? [mine, mineKind] : [outside, outsideKind];
          const text = own.get(at);
          return text === undefined ? [line] : edited(line, text, ownKind);
        })
        .join('');
      assert.deepEqual(
        mergeText(base.join(''), apply(base, outside, outsideKind), apply(base, mine, mineKind)),
        { conflicts: 0, text: expected }
      );
    })
  );
});

// Methods that hold and end with the same few lines, as they do in code; only their names differ.
const body = fc.array(fc.constantFrom('  return;\n', '  }\n', '  save();\n'), {
  maxLength: 5,
  minLength: 1,
});
const method = (name: string, lines: string[]): string[] => [`f ${name}\n`, '{\n', ...lines, '}\n'];
const change = fc.constantFrom('add above', 'add below', 'delete', 'edit', 'insert', 'remove');

test('mergeText never moves a change into another method', async () => {
  await fc.assert(
    fc.property(
      fc.array(body, { maxLength: 5, minLength: 2 }),
      fc.nat(),
      fc.nat(),
      change,
      change,
      body,
      fc.nat(),
      (bodies, one, other, mineChange, outsideChange, added, place) => {
        const mineAt = one % bodies.length;
        const outsideAt = (mineAt + 1 + (other % (bodies.length - 1))) % bodies.length;
        const changed = (lines: string[], owner: string, what: string): string[] => {
          const at = 2 + (place % (lines.length - 3));
          if (what === 'add above') return [...method(owner, added), '\n', ...lines];
          if (what === 'add below') return [...lines, '\n', ...method(owner, added)];
          if (what === 'delete') return [];
          if (what === 'remove') return lines.filter((_, index) => index !== at);
          return lines.flatMap((line, index) =>
            index === at
              ? edited(line, `  ${owner}\n`, what === 'edit' ? 'replace' : 'insert')
              : [line]
          );
        };
        const build = (mine: boolean, outside: boolean): string =>
          bodies
            .map((lines, at) => {
              const whole = method(`${at}`, lines);
              const byMine = mine && at === mineAt;
              const byOutside = outside && at === outsideAt;
              if (byMine) return changed(whole, 'mine', mineChange).join('');
              return (byOutside ? changed(whole, 'outside', outsideChange) : whole).join('');
            })
            .join('\n');
        const merged = mergeText(build(false, false), build(false, true), build(true, false));
        if (merged.conflicts === 0) assert.equal(merged.text, build(true, true));
      }
    )
  );
});

test('mergeText gives both sides the same say among repeated lines', async () => {
  const text = repeated.map((lines) => lines.join(''));
  await fc.assert(
    fc.property(text, text, text, (base, one, other) => {
      const forward = mergeText(base, one, other);
      const backward = mergeText(base, other, one);
      assert.equal(forward.conflicts, backward.conflicts);
      if (forward.conflicts === 0) assert.equal(forward.text, backward.text);
    })
  );
});
