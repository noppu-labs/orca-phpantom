// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseWorkspaceEdit,
  splitWorkspaceEdit,
} from '../../../../../editor/src/modules/language/lsp/workspace-edit.ts';

test('splitWorkspaceEdit separates this document from other files', () => {
  const edit = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  const split = splitWorkspaceEdit(
    {
      changes: {
        'file:///a': [{ range: edit, newText: 'x' }],
        'file:///b': [{ range: edit, newText: 'y' }],
      },
    },
    'file:///a'
  );
  assert.equal(split.own.length, 1);
  assert.equal(split.own[0].text, 'x');
  assert.equal(split.otherFiles, 1);
  assert.deepEqual(splitWorkspaceEdit({ changes: null, documentChanges: null }, 'file:///a'), {
    otherFiles: 0,
    own: [],
  });
});

const origin = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

// Why: half the edits would leave the old name in some places and the new one in others.
test('edits for one file are taken together, whichever way its URI is spelled', () => {
  const edit = (newText: string) => ({ range: origin, newText });
  const split = splitWorkspaceEdit(
    {
      changes: {
        'file:///w/A%20b.php': [edit('one')],
        'file:///w/A b.php': [edit('two')],
        'file:///w/C%20d.php': [edit('three')],
        'file:///w/C d.php': [edit('four')],
      },
    },
    'file:///w/A%20b.php'
  );
  assert.deepEqual(
    split.own.map(({ text }) => text),
    ['one', 'two']
  );
  assert.equal(split.otherFiles, 1);
});

// LSP: a client that supports `documentChanges` prefers them over `changes`. Taking both would make each edit twice.
test('an edit sent both ways is made once', () => {
  const edits = [{ range: origin, newText: 'x' }];
  const split = splitWorkspaceEdit(
    {
      changes: { 'file:///a': edits },
      documentChanges: [{ textDocument: { uri: 'file:///a' }, edits }],
    },
    'file:///a'
  );
  assert.equal(split.own.length, 1);
  assert.equal(split.otherFiles, 0);
});

test('an empty documentChanges does not hide the changes beside it', () => {
  const changes = { 'file:///a': [{ range: origin, newText: 'x' }] };
  assert.equal(splitWorkspaceEdit({ changes, documentChanges: [] }, 'file:///a').own.length, 1);
});

test('splitWorkspaceEdit keeps nothing for the document when its key is empty', () => {
  const edit = { range: origin, newText: 'x' };
  assert.deepEqual(splitWorkspaceEdit({ changes: { '': [edit] } }, ''), {
    otherFiles: 0,
    own: [],
  });
  assert.deepEqual(splitWorkspaceEdit({ changes: { 'file:///a.php': [] } }, 'file:///a.php'), {
    otherFiles: 0,
    own: [],
  });
});

test('parseWorkspaceEdit takes edits by file, edits by document and file operations, as sent', () => {
  const edits = [{ range: origin, newText: 'x' }];
  for (const edit of [
    {},
    { changes: null, documentChanges: null },
    { changes: { 'file:///a.php': edits } },
    {
      documentChanges: [
        { textDocument: { uri: 'file:///a.php', version: null }, edits },
        { kind: 'create', uri: 'file:///b.php' },
        { kind: 'rename', oldUri: 'file:///b.php', newUri: 'file:///c.php' },
        { kind: 'delete', uri: 'file:///c.php' },
      ],
    },
  ]) {
    assert.equal(parseWorkspaceEdit(edit), edit);
  }
});

// Why: half an edit would damage the file.
test('an edit with one malformed part is no edit', () => {
  const good = { range: origin, newText: 'x' };
  const inA = { textDocument: { uri: 'file:///a.php' }, edits: [good] };
  for (const broken of [
    { changes: { 'file:///a.php': [good, { newText: 'y' }] } },
    { changes: { 'file:///a.php': [good], 'file:///b.php': good } },
    { changes: [] },
    { changes: {}, documentChanges: {} },
    { documentChanges: [inA, null] },
    { documentChanges: [inA, { ...inA, edits: [{ range: origin }] }] },
    { documentChanges: [inA, { textDocument: {}, edits: [] }] },
    { documentChanges: [inA, { textDocument: null, edits: [] }] },
    { documentChanges: [inA, { edits: [good] }] },
    { documentChanges: [inA, { kind: 'move' }] },
  ]) {
    assert.equal(parseWorkspaceEdit(broken), null, JSON.stringify(broken));
  }
  for (const odd of [null, undefined, true, 'abc', 3, []]) {
    assert.equal(parseWorkspaceEdit(odd), null);
  }
});
