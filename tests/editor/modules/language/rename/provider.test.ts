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

test('a falsy prepareRename answer rejects; a falsy defaultBehavior is read as a range', async () => {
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
    await assert.rejects(
      provider('registerRenameProvider').resolveRenameLocation(model, position, token),
      /no range/u,
      String(value)
    );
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
