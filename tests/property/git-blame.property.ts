import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countLines } from '../../src/services/git-blame.ts';
import { anyText, fc } from './setup.ts';

// Reference count: split on every line break, then drop a last empty piece.
const splitCount = (text: string): number => {
  const pieces = text.split(/\r\n|\r|\n/u);
  if (pieces.at(-1) === '') pieces.pop();
  return pieces.length;
};

// Line breaks packed close, so CR LF pairs, lone CRs and a trailing break come up often.
const lined = fc
  .array(
    fc.oneof(
      { arbitrary: anyText({ maxLength: 3 }), weight: 1 },
      { arbitrary: fc.constantFrom('\r\n', '\n', '\r'), weight: 2 }
    ),
    { size: 'medium' }
  )
  .map((parts) => parts.join(''));

test('countLines matches the split count up to the limit, and passes the limit when the split count does', async () => {
  await fc.assert(
    fc.property(fc.oneof(anyText(), lined), fc.nat({ max: 40 }), (text, max) => {
      const expected = splitCount(text);
      const counted = countLines(text, max);
      if (expected <= max) assert.equal(counted, expected);
      else assert.ok(counted > max && counted <= expected);
    })
  );
});
