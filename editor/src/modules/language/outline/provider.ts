// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// The outline in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../../src/utils/json.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { asksFor } from '../lsp/not-asked.ts';
import { disposeAll, SERVER_NAME } from '../lsp/shared.ts';
import { outlineSymbols, type NoteOutlineCut } from '../lsp/symbols.ts';
import { toDocumentSymbols } from './convert.ts';

function registerOutline(feature: FeatureContext, noteOutlineCut: NoteOutlineCut): Disposable {
  const { askDetailed, capabilities, ctx, language, ours } = feature;
  if (!asksFor(language, 'documentSymbols') || !isTruthy(capabilities.documentSymbolProvider)) {
    return disposeAll([]);
  }
  return ctx.monaco.languages.registerDocumentSymbolProvider(language, {
    displayName: SERVER_NAME,
    async provideDocumentSymbols(textModel, token) {
      if (!ours(textModel)) return null;
      const answer = await askDetailed('textDocument/documentSymbol', {}, token, {
        kind: 'background',
      });
      if (answer) noteOutlineCut(answer.truncated);
      const symbols = outlineSymbols(answer?.result);
      return symbols ? toDocumentSymbols(symbols) : null;
    },
  });
}

export { registerOutline };
