// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  diagnosticsTouching,
  parseCodeAction,
  parseCodeActions,
  toCodeAction,
} from '../../../../../editor/src/modules/language/code-actions/convert.ts';
import { toInlayHint } from '../../../../../editor/src/modules/language/inlay-hints/convert.ts';

const U = 'file:///w/app/A.php';

const M = 'inmemory://phpantom/d1.php';

const at = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to },
});

test('a data-only action needs resolve; a bare command is dropped', () => {
  assert.equal(
    toCodeAction(
      {
        title: 'Extract function',
        kind: 'refactor.extract',
        data: { action_kind: 'refactor.extractFunction' },
      },
      U,
      M
    )?.needsResolve,
    true
  );
  assert.equal(
    toCodeAction(
      { title: 'Run', command: { title: 'x', command: 'phpantom.navigateToPrototype' } },
      U,
      M
    ),
    null
  );
});

// Why: `data` may be any JSON, null included, and only the server knows what its own null means.
test('an action whose data is null can still be resolved', () => {
  assert.equal(toCodeAction({ data: null, title: 't' }, U, M)?.needsResolve, true);
});

test('an action with edits to other files reports them', () => {
  const action = toCodeAction(
    {
      title: 'Implement interface',
      kind: 'quickfix',
      isPreferred: true,
      edit: {
        changes: {
          [U]: [{ range: at(2, 0, 0), newText: 'use B;\n' }],
          'file:///w/app/B.php': [{ range: at(0, 0, 0), newText: 'x' }],
        },
      },
    },
    U,
    M
  );
  assert.equal(action?.otherFiles, 1);
  assert.equal(action?.needsResolve, false);
  assert.equal(action?.isPreferred, true);
  assert.deepEqual(action?.edit, {
    edits: [
      {
        resource: M,
        textEdit: {
          range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 1 },
          text: 'use B;\n',
        },
        versionId: undefined,
      },
    ],
  });
});

test('a file create, rename or delete in an edit counts as another file', () => {
  const action = toCodeAction(
    {
      title: 'Move class',
      edit: { documentChanges: [{ kind: 'create', uri: 'file:///w/app/C.php' } as never] },
    },
    U,
    M
  );
  assert.equal(action?.otherFiles, 1);
  assert.deepEqual(action?.edit, { edits: [] });
});

test('code actions get back the diagnostics that touch the range, as the server sent them', () => {
  const near = { range: at(4, 2, 9), message: 'unused import', data: { id: 7 } };
  const far = { range: at(10, 0, 3), message: 'elsewhere' };
  const touching = { range: at(5, 0, 1), message: 'starts where the range ends' };
  assert.deepEqual(
    diagnosticsTouching([near, far, touching], {
      start: { line: 4, character: 9 },
      end: { line: 5, character: 0 },
    }),
    [near, touching]
  );
});

test('an action computed against a version carries it on every edit, so Monaco refuses it once the text moves', () => {
  const action = toCodeAction(
    {
      title: 'Alias',
      kind: 'refactor.rewrite',
      edit: { changes: { [U]: [{ range: at(6, 4, 4), newText: 'X' }] } },
    },
    U,
    M,
    12
  );
  assert.equal(action?.edit?.edits[0].versionId, 12);
});

test('toCodeAction leaves out an empty kind, a false or missing isPreferred and an empty or missing reason', () => {
  for (const extra of [
    {},
    { kind: '' },
    { isPreferred: false },
    { disabled: { reason: '' } },
    { kind: '', isPreferred: false, disabled: { reason: '' } },
  ]) {
    const action = toCodeAction({ title: 't', data: 1, ...extra }, 'file:///a.php', 'm');
    assert.deepEqual(
      action,
      { title: 't', needsResolve: true, otherFiles: 0 },
      JSON.stringify(extra)
    );
  }
  assert.deepEqual(
    toCodeAction(
      { title: 't', data: 1, kind: 'quickfix', isPreferred: true, disabled: { reason: 'r' } },
      'file:///a.php',
      'm'
    ),
    {
      title: 't',
      kind: 'quickfix',
      isPreferred: true,
      disabled: 'r',
      needsResolve: true,
      otherFiles: 0,
    }
  );
});

test('truthy non-boolean flags a server sends count as set', () => {
  assert.equal(
    toCodeAction({ title: 't', data: 1, isPreferred: 1 }, 'file:///a.php', 'm')?.isPreferred,
    true
  );
  const hint = toInlayHint({
    position: { line: 0, character: 0 },
    label: 'x',
    paddingLeft: 1,
    paddingRight: 'yes',
  });
  assert.equal(hint.paddingLeft, true);
  assert.equal(hint.paddingRight, true);
});

test('one malformed action is left out and the rest stay, each as sent; an answer that is no list has none', () => {
  const edit = { changes: { [U]: [{ range: at(0, 0, 1), newText: 'x' }] } };
  const first = { edit, title: 'first' };
  const last = {
    data: 1,
    disabled: null,
    edit: null,
    isPreferred: null,
    kind: null,
    title: 'last',
  };
  for (const broken of [
    null,
    'a',
    {},
    { title: 7 },
    { kind: 7, title: 't' },
    { disabled: 'no', title: 't' },
    { disabled: { reason: 7 }, title: 't' },
    { edit: { changes: { [U]: [{ newText: 'x' }] } }, title: 't' },
  ]) {
    const kept = parseCodeActions([first, broken, last]);
    assert.equal(kept?.length, 2, JSON.stringify(broken));
    assert.equal(kept?.[0], first);
    assert.equal(kept?.[1], last);
    assert.equal(parseCodeAction(broken), null, JSON.stringify(broken));
  }
  assert.equal(parseCodeAction(first), first);
  for (const odd of [null, undefined, {}, 'abc']) assert.equal(parseCodeActions(odd), null);
});
