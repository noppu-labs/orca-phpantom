// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Formatting a document or a range in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../../src/utils/json.ts';
import type { monaco } from '../../../platform/monaco/monaco.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { asksFor } from '../lsp/not-asked.ts';
import { toLspRange } from '../lsp/positions.ts';
import { disposeAll, SERVER_NAME } from '../lsp/shared.ts';
import { isTextEditList, toMonacoEdit } from '../lsp/text-edits.ts';

// Why 60 s, twice Orca's default: PHPantom may run Pint to format, which can be slow on a cold start.
const FORMAT_TIMEOUT_MS = 60_000;

const edits = (list: unknown): monaco.languages.TextEdit[] | null =>
  isTextEditList(list) ? list.map((edit) => toMonacoEdit(edit)) : null;
const formatting = (
  options: monaco.languages.FormattingOptions
): { options: { tabSize: number; insertSpaces: boolean } } => ({
  options: { insertSpaces: options.insertSpaces, tabSize: options.tabSize },
});

function registerFormatting(feature: FeatureContext): Disposable {
  const { ask, capabilities, ctx, language, ours } = feature;
  const { languages } = ctx.monaco;
  const registered: Disposable[] = [];
  if (!asksFor(language, 'formatting')) return disposeAll(registered);
  if (isTruthy(capabilities.documentFormattingProvider)) {
    registered.push(
      languages.registerDocumentFormattingEditProvider(language, {
        displayName: SERVER_NAME,
        async provideDocumentFormattingEdits(textModel, options, token) {
          if (!ours(textModel)) return null;
          return edits(
            await ask('textDocument/formatting', formatting(options), token, {
              kind: 'user',
              timeoutMs: FORMAT_TIMEOUT_MS,
            })
          );
        },
      })
    );
  }
  if (isTruthy(capabilities.documentRangeFormattingProvider)) {
    registered.push(
      languages.registerDocumentRangeFormattingEditProvider(language, {
        displayName: SERVER_NAME,
        async provideDocumentRangeFormattingEdits(textModel, range, options, token) {
          if (!ours(textModel)) return null;
          return edits(
            await ask(
              'textDocument/rangeFormatting',
              { range: toLspRange(range), ...formatting(options) },
              token,
              { kind: 'user', timeoutMs: FORMAT_TIMEOUT_MS }
            )
          );
        },
      })
    );
  }
  return disposeAll(registered);
}

export { registerFormatting };
