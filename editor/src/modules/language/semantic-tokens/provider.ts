// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Semantic colouring in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../../src/utils/json.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { asksFor } from '../lsp/not-asked.ts';
import { capability, disposeAll, noop } from '../lsp/shared.ts';
import { parseLegend, parseSemanticTokens, toSemanticTokens } from './convert.ts';

function registerSemanticTokens(feature: FeatureContext): Disposable {
  const { ask, bridge, capabilities, ctx, language, ours } = feature;
  const legend = parseLegend(capability(capabilities, 'semanticTokensProvider', 'legend'));
  if (
    !asksFor(language, 'semanticTokens') ||
    !legend ||
    !isTruthy(capability(capabilities, 'semanticTokensProvider', 'full'))
  ) {
    return disposeAll([]);
  }
  const changed = new ctx.monaco.Emitter<void>();
  return disposeAll([
    changed,
    bridge.onRefresh((kinds) => {
      if (kinds.includes('semanticTokens')) changed.fire();
    }),
    ctx.monaco.languages.registerDocumentSemanticTokensProvider(language, {
      getLegend: () => legend,
      onDidChange: changed.event,
      async provideDocumentSemanticTokens(textModel, _lastResultId, token) {
        if (!ours(textModel)) return null;
        const tokens = parseSemanticTokens(
          await ask('textDocument/semanticTokens/full', {}, token, { kind: 'background' })
        );
        // Why throw: Monaco wipes the colouring on an empty answer but keeps it on an error, and a message with "busy" in it is not reported.
        // No answer means not now, not "no tokens", and one that cannot be read says no more.
        if (!tokens) throw new Error('PHPantom is busy');
        return toSemanticTokens(tokens);
      },
      releaseDocumentSemanticTokens: noop,
    }),
  ]);
}

export { registerSemanticTokens };
