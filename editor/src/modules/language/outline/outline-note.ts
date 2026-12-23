// The note that says an outline came back cut, so a method missing from it, or missing its author row, is not read as absent.

import { clearNote, showNote } from '../../../platform/page/notes.ts';
import type { NoteOutlineCut } from '../lsp/symbols.ts';

const OUTLINE_NOTE = 'outline-cut';

/** The note for an outline that lost `dropped` symbols to Orca's size limits, or null when nothing was cut. */
function outlineCutText(dropped: number): string | null {
  if (dropped <= 0) return null;
  const count = dropped.toLocaleString('en-US');
  return dropped === 1
    ? 'The outline was too large to send whole: its last symbol, and its author row, are left out.'
    : `The outline was too large to send whole: its last ${count} symbols, and their author rows, are left out.`;
}

/**
 * Shows the note when the cut count changes, and clears it when an outline arrives whole.
 * The outline is asked for again after every edit, so a note the person dismissed stays dismissed until the count changes.
 */
function outlineCutNotifier(show: (text: string) => void, clear: () => void): NoteOutlineCut {
  let noted = 0;
  return (dropped) => {
    if (dropped === noted) return;
    noted = dropped;
    const text = outlineCutText(dropped);
    if (text === null) clear();
    else show(text);
  };
}

/** The notifier over the page's notes. A frame needs one, shared by all who ask for the outline: it holds the count last shown. */
const pageOutlineCutNotifier = (): NoteOutlineCut =>
  outlineCutNotifier(
    (text) => {
      showNote('info', text, OUTLINE_NOTE);
    },
    () => {
      clearNote(OUTLINE_NOTE);
    }
  );

export { outlineCutNotifier, outlineCutText, pageOutlineCutNotifier };
