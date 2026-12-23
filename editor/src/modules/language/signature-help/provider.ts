// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Signature help in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../../src/utils/json.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { asksFor } from '../lsp/not-asked.ts';
import { atCursor } from '../lsp/positions.ts';
import { capability, disposeAll, listOrUndefined, noop } from '../lsp/shared.ts';
import { isSignatureHelp, toSignatureHelp } from './convert.ts';

function registerSignatureHelp(feature: FeatureContext): Disposable {
  const { ask, capabilities, ctx, language, ours } = feature;
  if (!asksFor(language, 'signatureHelp') || !isTruthy(capabilities.signatureHelpProvider)) {
    return disposeAll([]);
  }
  return ctx.monaco.languages.registerSignatureHelpProvider(language, {
    async provideSignatureHelp(textModel, position, token, context) {
      if (!ours(textModel)) return null;
      const result = await ask(
        'textDocument/signatureHelp',
        {
          ...atCursor(position),
          // Both number these trigger kinds the same way: 1 invoked, 2 character, 3 content change.
          context: {
            isRetrigger: context.isRetrigger,
            triggerKind: context.triggerKind,
            ...(context.triggerCharacter === undefined || context.triggerCharacter === ''
              ? {}
              : { triggerCharacter: context.triggerCharacter }),
          },
        },
        token,
        // Why passive: it is asked as someone types. One asked for by its command (invoked, 1) is treated the same.
        { kind: 'passive' }
      );
      const help = isSignatureHelp(result) ? result : undefined;
      if (help === undefined || !isTruthy(help.signatures?.length)) return null;
      return { dispose: noop, value: toSignatureHelp(help) };
    },
    signatureHelpRetriggerCharacters: listOrUndefined(
      capability(capabilities, 'signatureHelpProvider', 'retriggerCharacters')
    ),
    signatureHelpTriggerCharacters: listOrUndefined(
      capability(capabilities, 'signatureHelpProvider', 'triggerCharacters')
    ),
  });
}

export { registerSignatureHelp };
