import assert from 'node:assert/strict';
import { test } from 'node:test';

import { registerSignatureHelp } from '../../../../../editor/src/modules/language/signature-help/provider.ts';
import { position, registerFeature, token } from '../../../../helpers/fake-monaco.ts';

const setup = (capabilities: Record<string, unknown>, answers: Record<string, unknown> = {}) =>
  registerFeature(registerSignatureHelp, capabilities, answers);

test('signature help leaves out an empty trigger character and answers null for no signatures', async () => {
  for (const result of [null, {}, { signatures: [] }]) {
    for (const triggerCharacter of ['', undefined]) {
      const { provider, model, asked } = setup(
        { signatureHelpProvider: {} },
        { 'textDocument/signatureHelp': result }
      );
      const help = await provider('registerSignatureHelpProvider').provideSignatureHelp(
        model,
        position,
        token,
        {
          isRetrigger: false,
          triggerKind: 1,
          ...(triggerCharacter === undefined ? {} : { triggerCharacter }),
        }
      );
      assert.equal(help, null, JSON.stringify(result));
      assert.equal('triggerCharacter' in asked[0].params.context, false);
    }
  }
});
