// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cutNoteFor,
  cutResultsNote,
  mapLocations,
  parseLocations,
} from '../../../../../editor/src/modules/language/lsp/places.ts';

test('parseLocations handles a single location, a list and links', () => {
  const range = { start: { line: 0, character: 1 }, end: { line: 0, character: 4 } };
  assert.equal(parseLocations({ uri: 'file:///a', range }).length, 1);
  assert.equal(
    parseLocations([
      { uri: 'file:///a', range },
      { uri: 'file:///b', range },
    ]).length,
    2
  );
  assert.deepEqual(
    parseLocations([{ targetUri: 'file:///c', targetRange: range, targetSelectionRange: range }])[0]
      .uri,
    'file:///c'
  );
  assert.deepEqual(parseLocations(null), []);
});

test('one malformed place is left out and the rest stay, in order', () => {
  const range = { start: { line: 0, character: 1 }, end: { line: 0, character: 4 } };
  const answer = [
    { uri: 'file:///a', range },
    null,
    [],
    'file:///x',
    { uri: 'file:///x' },
    { uri: 7, range },
    { uri: 'file:///x', range: { start: range.start } },
    { targetUri: 'file:///x', targetSelectionRange: range },
    { targetUri: 7, targetRange: range },
    { targetUri: 'file:///x', targetRange: range, targetSelectionRange: 'here' },
    { targetUri: 'file:///b', targetRange: range, targetSelectionRange: null },
  ];
  assert.deepEqual(
    parseLocations(answer).map(({ uri }) => uri),
    ['file:///a', 'file:///b']
  );
});

test('an answer that is no place leads nowhere', () => {
  for (const answer of [null, undefined, false, 0, '', Number.NaN, 1, 'x', {}]) {
    assert.deepEqual(parseLocations(answer), [], JSON.stringify(answer));
  }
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

test('the note for a cut list counts in the singular and the plural', () => {
  assert.equal(cutResultsNote(1, 1), 'Showing the first 1 result; 1 more was cut.');
  assert.equal(cutResultsNote(2400, 3600), 'Showing the first 2400 results; 3600 more were cut.');
});
