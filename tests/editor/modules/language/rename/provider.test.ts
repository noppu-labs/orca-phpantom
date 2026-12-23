import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerRename } from '../../../../../editor/src/modules/language/rename/provider.ts';
import { FALSY, position, registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const setup = (capabilities: Record<string, unknown>, answers: Record<string, unknown> = {}) =>
  registerFeature(registerRename, capabilities, answers);

test('a falsy rename answer renames nothing', async () => {
  for (const value of FALSY) {
    const { provider, model } = setup({ renameProvider: true }, { 'textDocument/rename': value });
    assert.equal(
      await provider('registerRenameProvider').provideRenameEdits(model, position, 'x', token),
      null,
      String(value)
    );
  }
});

test('a falsy prepareRename answer rejects, and so does one without a range', async () => {
  for (const value of FALSY) {
    const { provider, model } = setup(
      { renameProvider: { prepareProvider: true } },
      { 'textDocument/prepareRename': value }
    );
    const answer = await provider('registerRenameProvider').resolveRenameLocation(
      model,
      position,
      token
    );
    assert.equal(answer.rejectReason, "This can't be renamed.", String(value));
  }
  for (const value of FALSY) {
    const { provider, model } = setup(
      { renameProvider: { prepareProvider: true } },
      { 'textDocument/prepareRename': { defaultBehavior: value } }
    );
    const answer = await provider('registerRenameProvider').resolveRenameLocation(
      model,
      position,
      token
    );
    assert.equal(answer.rejectReason, "This can't be renamed.", String(value));
  }
  const { provider, model } = setup(
    { renameProvider: { prepareProvider: true } },
    { 'textDocument/prepareRename': { defaultBehavior: true } }
  );
  assert.equal(
    await provider('registerRenameProvider').resolveRenameLocation(model, position, token),
    null
  );
});

test('a rename carries the version it was asked for, so Monaco refuses it once the text moves', async () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } };
  const { provider, model } = setup(
    { renameProvider: true },
    { 'textDocument/rename': { changes: { 'file:///w/A.php': [{ newText: 'x', range }] } } }
  );
  let version = 7;
  Object.assign(model, { getVersionId: () => version });
  const renaming = provider('registerRenameProvider').provideRenameEdits(
    model,
    position,
    'x',
    token
  );
  version = 8;
  assert.deepEqual(await renaming, {
    edits: [
      {
        resource: model.uri,
        textEdit: {
          range: { endColumn: 5, endLineNumber: 1, startColumn: 1, startLineNumber: 1 },
          text: 'x',
        },
        versionId: 7,
      },
    ],
  });
});

// Why: half the edits would leave the old name in some places and the new one in others.
test('a rename with one malformed edit changes nothing', async () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } };
  const good = { newText: 'x', range };
  const { provider, model } = setup(
    { renameProvider: true },
    { 'textDocument/rename': { changes: { 'file:///w/A.php': [good, { newText: 'x' }] } } }
  );
  assert.equal(
    await provider('registerRenameProvider').provideRenameEdits(model, position, 'x', token),
    null
  );
});
