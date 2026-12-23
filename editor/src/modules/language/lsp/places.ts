// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// The places an answer leads to, for navigation and for the code lenses that list places, and the note for a list that was cut.

import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { sameUri } from '../../../../../src/utils/uri.ts';
import { fromLspRange, isRange, type LspRange, type MonacoRange } from './positions.ts';

const NAVIGATION_NOTE = 'phpantom-navigation';

interface Location {
  uri: string;
  range: MonacoRange;
}

type LspLocation =
  | { uri: string; range: LspRange }
  | { targetUri: string; targetSelectionRange: LspRange; targetRange: LspRange };

const isLocation = (value: unknown): value is LspLocation => isRecord(value);

/** Locations (or links) as plain {uri, range}, whichever shape the server used, or none. */
function normalizeLocations(result: unknown): { uri: string; range: MonacoRange }[] {
  let list: unknown[] = [];
  if (Array.isArray(result)) list = result;
  else if (isTruthy(result)) list = [result];
  return list.map((item) => {
    // Why throw: anything else has no location to read, and reading one from it throws too.
    if (!isLocation(item)) throw new TypeError('a location is not an object');
    return 'targetUri' in item
      ? { range: fromLspRange(item.targetSelectionRange ?? item.targetRange), uri: item.targetUri }
      : { range: fromLspRange(item.range), uri: item.uri };
  });
}

/** A location or a location link with every field `normalizeLocations` reads. */
const isPlace = (value: unknown): boolean => {
  if (!isRecord(value)) return false;
  if ('targetUri' in value) {
    return (
      typeof value.targetUri === 'string' &&
      isRange(value.targetRange) &&
      (value.targetSelectionRange === undefined || isRange(value.targetSelectionRange))
    );
  }
  return typeof value.uri === 'string' && isRange(value.range);
};

/** Results in the open document point at the editor's model; the rest keep their `file:` URIs. */
function mapLocations(locations: Location[], documentUri: string, modelUri: string): Location[] {
  return locations.map((location) =>
    sameUri(location.uri, documentUri) ? { ...location, uri: modelUri } : location
  );
}

const cutResultsNote = (shown: number, cut: number): string =>
  `Showing the first ${shown} ${shown === 1 ? 'result' : 'results'}; ${cut} more ${cut === 1 ? 'was' : 'were'} cut.`;

/** The note for a query whose list was cut: counts what is shown, and is null (clear the note) when nothing was cut. */
const cutNoteFor = (shown: number, cut: number): string | null =>
  cut > 0 ? cutResultsNote(shown, cut) : null;

export { NAVIGATION_NOTE, normalizeLocations, isPlace, mapLocations, cutResultsNote, cutNoteFor };
export type { Location };
