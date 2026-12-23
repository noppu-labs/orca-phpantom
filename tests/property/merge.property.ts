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

// Which side edits each second line, if either: edits on neighbouring lines are a conflict, not a merge.
const sides = fc.array(fc.constantFrom('mine', 'outside', 'neither'), {
  maxLength: 12,
  minLength: 12,
});
const kind = fc.constantFrom<Kind>('replace', 'insert');

test('mergeText keeps each edit once, and nothing else, among repeated lines', () => {
  fc.assert(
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

test('mergeText does not depend on which side is which, conflicts aside', () => {
  const text = repeated.map((lines) => lines.join(''));
  fc.assert(
    fc.property(text, text, text, (base, one, other) => {
      const forward = mergeText(base, one, other);
      const backward = mergeText(base, other, one);
      assert.equal(forward.conflicts, backward.conflicts);
      if (forward.conflicts === 0) assert.equal(forward.text, backward.text);
    })
  );
});
