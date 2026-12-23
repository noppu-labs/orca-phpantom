// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// The places an answer leads to, for navigation and for the code lenses that list places, and the note for a list that was cut.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import { sameUri } from '../../../../../src/utils/uri.ts';
import { isString, optional } from './checks.ts';
import { fromLspRange, isRange, type Place } from './positions.ts';

const NAVIGATION_NOTE = 'phpantom-navigation';

type LspLocation =
  | { uri: string; range: LspRange }
  | { targetUri: string; targetSelectionRange?: LspRange | null; targetRange: LspRange };

/** A location or a location link with every field `parseLocations` reads. */
const isLspLocation = (value: unknown): value is LspLocation => {
  if (!isRecord(value)) return false;
  if ('targetUri' in value) {
    return (
      isString(value.targetUri) &&
      isRange(value.targetRange) &&
      optional(value.targetSelectionRange, isRange)
    );
  }
  return isString(value.uri) && isRange(value.range);
};

/** The places of an answer, whichever shape the server used: one or a list, locations or links. One that is malformed is left out and the rest stay. */
function parseLocations(answer: unknown): Place[] {
  const list: unknown[] = Array.isArray(answer) ? answer : [answer];
  return list
    .filter((item) => isLspLocation(item))
    .map((item) =>
      'targetUri' in item
        ? {
            range: fromLspRange(item.targetSelectionRange ?? item.targetRange),
            uri: item.targetUri,
          }
        : { range: fromLspRange(item.range), uri: item.uri }
    );
}

/** Results in the open document point at the editor's model; the rest keep their `file:` URIs. */
function mapLocations(locations: Place[], documentUri: string, modelUri: string): Place[] {
  return locations.map((location) =>
    sameUri(location.uri, documentUri) ? { ...location, uri: modelUri } : location
  );
}

const cutResultsNote = (shown: number, cut: number): string =>
  `Showing the first ${shown} ${shown === 1 ? 'result' : 'results'}; ${cut} more ${cut === 1 ? 'was' : 'were'} cut.`;

/** The note for a query whose list was cut: counts what is shown, and is null (clear the note) when nothing was cut. */
const cutNoteFor = (shown: number, cut: number): string | null =>
  cut > 0 ? cutResultsNote(shown, cut) : null;

export { NAVIGATION_NOTE, parseLocations, isLspLocation, mapLocations, cutResultsNote, cutNoteFor };
