// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Inlay hints in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import type { FeatureContext } from '../lsp/feature.ts';
import { toLspRange } from '../lsp/positions.ts';
import { disposeAll, noop, SERVER_NAME } from '../lsp/shared.ts';
import { inlayHintsWanted, parseInlayHints, toInlayHint } from './convert.ts';

function registerInlayHints(feature: FeatureContext): Disposable {
  const { ask, bridge, capabilities, ctx, language, ours } = feature;
  if (!inlayHintsWanted(language, capabilities)) return disposeAll([]);
  const changed = new ctx.monaco.Emitter<void>();
  return disposeAll([
    changed,
    bridge.onRefresh((kinds) => {
      if (kinds.includes('inlayHints')) changed.fire();
    }),
    ctx.monaco.languages.registerInlayHintsProvider(language, {
      displayName: SERVER_NAME,
      onDidChangeInlayHints: changed.event,
      async provideInlayHints(textModel, range, token) {
        if (!ours(textModel)) return null;
        const hints = parseInlayHints(
          await ask('textDocument/inlayHint', { range: toLspRange(range) }, token, {
            kind: 'background',
          })
        );
        if (!hints) return null;
        // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- LSP and Monaco number inlay hint kinds the same way (1 type, 2 parameter)
        return { dispose: noop, hints: hints.map((hint) => toInlayHint(hint)) };
      },
    }),
  ]);
}

export { registerInlayHints };
