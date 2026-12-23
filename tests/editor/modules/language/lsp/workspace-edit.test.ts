// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isCodeAction } from '../../../../../editor/src/modules/language/code-actions/convert.ts';
import { isHover } from '../../../../../editor/src/modules/language/hover/convert.ts';
import {
  parseWorkspaceEdit,
  splitWorkspaceEdit,
} from '../../../../../editor/src/modules/language/lsp/workspace-edit.ts';
import { isSignatureHelp } from '../../../../../editor/src/modules/language/signature-help/convert.ts';

test('splitWorkspaceEdit separates this document from other files', () => {
  const edit = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  const split = splitWorkspaceEdit(
    {
      changes: { 'file:///a': [{ range: edit, newText: 'x' }] },
      documentChanges: [
        { textDocument: { uri: 'file:///b' }, edits: [{ range: edit, newText: 'y' }] },
      ],
    },
    'file:///a'
  );
  assert.equal(split.own.length, 1);
  assert.equal(split.own[0].text, 'x');
  assert.equal(split.otherFiles, 1);
  assert.deepEqual(splitWorkspaceEdit(null, 'file:///a'), { own: [], otherFiles: 0 });
});

test('object guards reject null, arrays and other values, as reading a field from them gave nothing', () => {
  for (const guard of [isCodeAction, isHover, isSignatureHelp]) {
    for (const odd of [null, undefined, true, 'abc', 3, []]) {
      assert.equal(guard(odd), false);
    }
    assert.equal(guard({}), true);
  }
});

const origin = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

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
    { documentChanges: [inA, { edits: [good] }] },
    { documentChanges: [inA, { kind: 'move' }] },
  ]) {
    assert.equal(parseWorkspaceEdit(broken), null, JSON.stringify(broken));
  }
  for (const odd of [null, undefined, true, 'abc', 3, []]) {
    assert.equal(parseWorkspaceEdit(odd), null);
  }
});
