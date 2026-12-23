import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerCodeActions } from '../../../../../editor/src/modules/language/code-actions/provider.ts';
import { FALSY, registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const setup = (capabilities: Record<string, unknown>, answers: Record<string, unknown> = {}) =>
  registerFeature((feature) => registerCodeActions(feature, () => []), capabilities, answers);

test('code actions leave out an empty only, kind and reason, and a false isPreferred', async () => {
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  for (const only of ['', undefined]) {
    const { provider, model, asked } = setup(
      { codeActionProvider: { resolveProvider: true } },
      {
        'textDocument/codeAction': [
          { title: 'a', data: 1, kind: '', isPreferred: false, disabled: { reason: '' } },
          { title: 'b', data: 1 },
        ],
      }
    );
    const list = await provider('registerCodeActionProvider').provideCodeActions(
      model,
      range,
      { trigger: 1, ...(only === undefined ? {} : { only }) },
      token
    );
    assert.equal('only' in asked[0].params.context, false, String(only));
    assert.deepEqual(list.actions, [{ title: 'a' }, { title: 'b' }]);
  }
});

test('a falsy codeAction/resolve answer leaves the action as it was', async () => {
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  for (const value of FALSY) {
    const { provider, model } = setup(
      { codeActionProvider: { resolveProvider: true } },
      { 'textDocument/codeAction': [{ title: 'a', data: 1 }], 'codeAction/resolve': value }
    );
    const codeActions = provider('registerCodeActionProvider');
    const list = await codeActions.provideCodeActions(model, range, { trigger: 1 }, token);
    const [action] = list.actions;
    assert.equal(await codeActions.resolveCodeAction(action, token), action, String(value));
  }
});

test('a code action a server marks preferred with a truthy non-boolean is preferred', async () => {
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  const { provider, model } = setup(
    { codeActionProvider: { resolveProvider: true } },
    { 'textDocument/codeAction': [{ title: 'a', data: 1, isPreferred: 1 }] }
  );
  const list = await provider('registerCodeActionProvider').provideCodeActions(
    model,
    range,
    { trigger: 1 },
    token
  );
  assert.deepEqual(list.actions, [{ title: 'a', isPreferred: true }]);
});

test('a request sends back the same diagnostic objects PHPantom published', async () => {
  const diagnostic = {
    data: { id: 7 },
    message: 'Unused import',
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } },
  };
  const { provider, model, asked } = registerFeature(
    (feature) => registerCodeActions(feature, () => [diagnostic]),
    { codeActionProvider: true }
  );
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  await provider('registerCodeActionProvider').provideCodeActions(
    model,
    range,
    { trigger: 1 },
    token
  );
  assert.equal(asked[0]?.params.context.diagnostics[0], diagnostic);
});

const cursor = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };

test('the action sent to resolve is the one PHPantom sent', async () => {
  const raw = { data: { id: 7 }, title: 'a', unknown: { kept: true } };
  const { provider, model, asked } = setup(
    { codeActionProvider: { resolveProvider: true } },
    { 'textDocument/codeAction': [raw] }
  );
  const codeActions = provider('registerCodeActionProvider');
  const list = await codeActions.provideCodeActions(model, cursor, { trigger: 1 }, token);
  await codeActions.resolveCodeAction(list.actions[0], token);
  assert.equal(asked[1]?.params, raw);
});

test('a resolved action with one malformed edit changes nothing', async () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } };
  const edit = { changes: { 'file:///w/A.php': [{ newText: 'x', range }, { newText: 'y' }] } };
  const { provider, model } = setup(
    { codeActionProvider: { resolveProvider: true } },
    {
      'codeAction/resolve': { edit, title: 'a' },
      'textDocument/codeAction': [{ data: 1, title: 'a' }],
    }
  );
  const codeActions = provider('registerCodeActionProvider');
  const list = await codeActions.provideCodeActions(model, cursor, { trigger: 1 }, token);
  const [action] = list.actions;
  assert.equal(await codeActions.resolveCodeAction(action, token), action);
});
