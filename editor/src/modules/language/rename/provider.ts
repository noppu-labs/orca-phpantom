// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Rename in Monaco, answered by PHPantom, within this file only.

import type { Disposable } from 'orca';

import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { showNote } from '../../../platform/page/notes.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { asksFor } from '../lsp/not-asked.ts';
import { atCursor, fromLspRange } from '../lsp/positions.ts';
import { canceled, capability, disposeAll } from '../lsp/shared.ts';
import { EDIT_NOTE, isWorkspaceEdit, splitWorkspaceEdit } from '../lsp/workspace-edit.ts';
import { renameRange, renameReachesOtherFiles } from './convert.ts';

function registerRename(feature: FeatureContext): Disposable {
  const { ask, capabilities, ctx, documentUri, language, ours } = feature;
  if (!asksFor(language, 'rename') || !isTruthy(capabilities.renameProvider)) {
    return disposeAll([]);
  }
  const { monaco, model } = ctx;
  const prepares = Boolean(capability(capabilities, 'renameProvider', 'prepareProvider'));
  return monaco.languages.registerRenameProvider(language, {
    async provideRenameEdits(textModel, position, newName, token) {
      if (!ours(textModel)) return null;
      // The bridge drops an answer the text moved under; the stamp makes Monaco refuse it if it moves later.
      const versionId = model.getVersionId();
      const result = await ask('textDocument/rename', { ...atCursor(position), newName }, token, {
        kind: 'user',
      });
      if (!isTruthy(result)) return null;
      const split = splitWorkspaceEdit(isWorkspaceEdit(result) ? result : null, documentUri());
      if (split.otherFiles > 0) {
        const reason = renameReachesOtherFiles(split.otherFiles);
        // Why a note too: standalone Monaco only logs a rename's reject reason to the console.
        showNote('info', reason, EDIT_NOTE);
        return { edits: [], rejectReason: reason };
      }
      return {
        edits: split.own.map((textEdit) => ({ resource: model.uri, textEdit, versionId })),
      };
    },
    resolveRenameLocation: prepares
      ? async (textModel, position, token) => {
          if (!ours(textModel)) return null;
          const result = await ask('textDocument/prepareRename', atCursor(position), token, {
            kind: 'user',
          });
          if (token.isCancellationRequested) throw canceled();
          // Why reject: with nothing returned Monaco would offer to rename the word under the cursor.
          if (!isTruthy(result)) {
            return {
              range: new monaco.Range(
                position.lineNumber,
                position.column,
                position.lineNumber,
                position.column
              ),
              rejectReason: "This can't be renamed.",
              text: '',
            };
          }
          // The server either leaves the range to the client ...
          if (isRecord(result) && isTruthy(result.defaultBehavior)) return null;
          // ... or sends a range, alone or with a placeholder. Why not show the placeholder: for a class PHPantom 1.1.0 sends the fully qualified name while the range and the new name are the short one.
          const range = fromLspRange(renameRange(result));
          return { range, text: textModel.getValueInRange(range) };
        }
      : undefined,
  });
}

export { registerRename };
