// Opening what Monaco would open in another editor: the worker opens the file in an Orca tab.

import type { Disposable } from 'orca';

import type { EditorContext } from '../../../platform/monaco/editor-context.ts';
import { showNote } from '../../../platform/page/notes.ts';
import type { LspBridge } from '../../bridge/bridge.ts';
import { NAVIGATION_NOTE } from '../lsp/places.ts';
import { toLspRange, type MonacoRange } from '../lsp/positions.ts';

const NAVIGATE_NOTES = {
  'failed': "PHPantom couldn't open that file.",
  'not-a-file': "That definition is in PHP's built-in stubs, which have no file to open.",
  'outside-workspace': 'That definition is outside your open workspaces.',
} as const;

/**
 * Opens what Monaco would open in another editor (go to definition, a reference picked in the peek
 * list) as an Orca tab instead; the tab gets its reveal when it attaches. The model's own URI is left
 * to Monaco, which moves the cursor in this editor.
 */
function installOpener(ctx: EditorContext, bridge: Pick<LspBridge, 'navigate'>): Disposable {
  const { monaco, model } = ctx;
  return monaco.editor.registerEditorOpener({
    async openCodeEditor(_source, resource, selectionOrPosition) {
      if (resource.toString() === model.uri.toString()) return false;
      let range: MonacoRange = {
        endColumn: 1,
        endLineNumber: 1,
        startColumn: 1,
        startLineNumber: 1,
      };
      if (selectionOrPosition) {
        range =
          'startLineNumber' in selectionOrPosition
            ? selectionOrPosition
            : {
                endColumn: selectionOrPosition.column,
                endLineNumber: selectionOrPosition.lineNumber,
                startColumn: selectionOrPosition.column,
                startLineNumber: selectionOrPosition.lineNumber,
              };
      }
      const answer = await bridge.navigate(resource.toString(), toLspRange(range));
      if (!answer) return false;
      if (!answer.opened) showNote('info', NAVIGATE_NOTES[answer.reason], NAVIGATION_NOTE);
      return true;
    },
  });
}

export { installOpener };
