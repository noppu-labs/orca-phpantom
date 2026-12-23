// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cutNoteFor,
  mapLocations,
  normalizeLocations,
} from '../../../../../editor/src/modules/language/lsp/places.ts';

test('normalizeLocations handles a single location, a list and links', () => {
  const range = { start: { line: 0, character: 1 }, end: { line: 0, character: 4 } };
  assert.equal(normalizeLocations({ uri: 'file:///a', range }).length, 1);
  assert.equal(
    normalizeLocations([
      { uri: 'file:///a', range },
      { uri: 'file:///b', range },
    ]).length,
    2
  );
  assert.deepEqual(
    normalizeLocations([
      { targetUri: 'file:///c', targetRange: range, targetSelectionRange: range },
    ])[0].uri,
    'file:///c'
  );
  assert.deepEqual(normalizeLocations(null), []);
});

test('normalizeLocations throws on a location that is not an object, as reading it did', () => {
  assert.throws(() => normalizeLocations([null]), TypeError);
  assert.throws(() => normalizeLocations('file:///a'), TypeError);
  assert.throws(() => normalizeLocations([[]]), TypeError);
  assert.deepEqual(normalizeLocations(undefined), []);
  assert.deepEqual(normalizeLocations(0), []);
});

test('normalizeLocations takes any falsy answer as no locations, and throws on a truthy non-object', () => {
  for (const answer of [null, undefined, false, 0, '', Number.NaN]) {
    assert.deepEqual(normalizeLocations(answer), [], String(answer));
  }
  assert.throws(() => normalizeLocations(1), /not an object/u);
  assert.throws(() => normalizeLocations('x'), /not an object/u);
});

const r = (
  startLineNumber: number,
  startColumn: number,
  endLineNumber: number,
  endColumn: number
) => ({ startLineNumber, startColumn, endLineNumber, endColumn });

test('own-file locations point at the in-memory model', () => {
  assert.deepEqual(
    mapLocations(
      [
        { uri: 'file:///w/a.php', range: r(1, 1, 1, 4) },
        { uri: 'file:///w/B.php', range: r(9, 21, 9, 21) },
      ],
      'file:///w/a.php',
      'inmemory://phpantom/d1.php'
    ),
    [
      { uri: 'inmemory://phpantom/d1.php', range: r(1, 1, 1, 4) },
      { uri: 'file:///w/B.php', range: r(9, 21, 9, 21) },
    ]
  );
});

test('own-file locations match whichever way the server spells the URI', () => {
  assert.deepEqual(
    mapLocations(
      [{ uri: 'file:///c%3A/w/a.php', range: r(1, 1, 1, 1) }],
      'file:///C:/w/a.php',
      'inmemory://phpantom/d1.php'
    ),
    [{ uri: 'inmemory://phpantom/d1.php', range: r(1, 1, 1, 1) }]
  );
});

test('the cut note counts what is shown and goes away when nothing was cut', () => {
  assert.equal(cutNoteFor(2, 5), 'Showing the first 2 results; 5 more were cut.');
  assert.equal(cutNoteFor(2, 0), null);
});
