// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Hover in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../../src/utils/json.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { toMarkdown } from '../lsp/markdown.ts';
import { atCursor, fromLspRange } from '../lsp/positions.ts';
import { disposeAll } from '../lsp/shared.ts';
import { isHover } from './convert.ts';

function registerHover(feature: FeatureContext): Disposable {
  const { ask, capabilities, ctx, language, ours } = feature;
  if (!isTruthy(capabilities.hoverProvider)) return disposeAll([]);
  return ctx.monaco.languages.registerHoverProvider(language, {
    async provideHover(textModel, position, token) {
      if (!ours(textModel)) return null;
      const result = await ask('textDocument/hover', atCursor(position), token, {
        kind: 'passive',
      });
      const hover = isHover(result) ? result : undefined;
      const contents = toMarkdown(hover?.contents).map((value) => ({ value }));
      return contents.length > 0
        ? { contents, ...(hover?.range ? { range: fromLspRange(hover.range) } : {}) }
        : null;
    },
  });
}

export { registerHover };
