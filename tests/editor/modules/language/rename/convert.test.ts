// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  renameRange,
  renameReachesOtherFiles,
} from '../../../../../editor/src/modules/language/rename/convert.ts';

test('renameRange takes the range, or the answer itself when it is a bare range', () => {
  const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };
  assert.equal(renameRange(range), range);
  assert.equal(renameRange({ range, placeholder: 'Foo' }), range);
  // A null range falls back to the answer itself, as `result.range ?? result` did.
  const bare = { range: null, ...range };
  assert.equal(renameRange(bare), bare);
  for (const broken of [true, 'abc', 3, [], {}, { start: null, end: range.end }, { range: 5 }]) {
    assert.throws(() => renameRange(broken), TypeError);
  }
});

test('a rename that reaches other files says how many, in the singular and the plural', () => {
  assert.equal(
    renameReachesOtherFiles(1),
    "Renaming here would also change 1 other file. Cross-file rename isn't supported yet."
  );
  assert.equal(
    renameReachesOtherFiles(4),
    "Renaming here would also change 4 other files. Cross-file rename isn't supported yet."
  );
});
