// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parsePrepareRename,
  renameReachesOtherFiles,
} from '../../../../../editor/src/modules/language/rename/convert.ts';

const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };

test('parsePrepareRename takes a range, alone or in a field, or the default behaviour', () => {
  assert.deepEqual(parsePrepareRename(range), { range });
  assert.deepEqual(parsePrepareRename({ placeholder: 'Foo', range }), { range });
  // A null field is a missing one, so the answer itself is the range.
  const bare = { range: null, ...range };
  assert.deepEqual(parsePrepareRename(bare), { range: bare });
  assert.equal(parsePrepareRename({ defaultBehavior: true }), 'default');
});

test('a prepareRename answer that gives no range is none', () => {
  for (const broken of [
    null,
    undefined,
    true,
    'abc',
    3,
    [],
    {},
    { defaultBehavior: false },
    { start: null, end: range.end },
    { start: { line: '1', character: 2 }, end: range.end },
    { range: 5 },
  ]) {
    assert.equal(parsePrepareRename(broken), null, JSON.stringify(broken));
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
