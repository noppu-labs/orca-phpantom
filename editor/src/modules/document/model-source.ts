// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// The Monaco model as the bridge reads it: its text, its version, and its changes as LSP incremental changes.

import type { LspContentChange } from '../../../../src/protocol.ts';
import type { EditorContext } from '../../platform/monaco/editor-context.ts';
import type { DocumentSource } from '../bridge/bridge.ts';
import { toLspRange, type MonacoRange } from '../language/lsp/positions.ts';

/** One of Monaco's content changes as an LSP incremental change; Monaco's ranges are against the text before it. */
const toLspContentChange = (change: {
  range: MonacoRange;
  text: string;
}): Extract<LspContentChange, { range: unknown }> => ({
  range: toLspRange(change.range),
  text: change.text,
});

function modelSource(ctx: EditorContext): DocumentSource {
  const { model, language } = ctx;
  return {
    getLength: () => model.getValueLength(),
    // The model's own text, not the BOM-keeping one Orca saves: Monaco's change positions are against it.
    getText: () => model.getValue(),
    getVersion: () => model.getVersionId(),
    language,
    onChanges: (listener) =>
      model.onDidChangeContent((event) => {
        listener(
          event.changes.map((change) => ({
            ...toLspContentChange(change),
            rangeLength: change.rangeLength,
          })),
          // A line-ending switch rewrites every line: send it whole, as setValue.
          event.isFlush || event.isEolChange
        );
      }),
  };
}

export { modelSource, toLspContentChange };
