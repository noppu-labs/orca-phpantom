// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Code lenses: which have a line to sit on, and the places their commands lead to.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import { sameUri } from '../../../../../src/utils/uri.ts';
import { isListOf, isString, optional } from '../lsp/checks.ts';
import { asksFor } from '../lsp/not-asked.ts';
import { isLspLocation, parseLocations } from '../lsp/places.ts';
import { fromLspRange, isPosition, isRange, type Place } from '../lsp/positions.ts';

interface LspCommand {
  title: string;
  command: string;
  arguments?: unknown[] | null;
}

interface LspCodeLens {
  range: LspRange;
  command?: LspCommand | null;
  data?: unknown;
}

// What the arguments hold is for the command to say: lensTargets reads those of the ones it knows.
const isCommand = (value: unknown): value is LspCommand =>
  isRecord(value) &&
  isString(value.title) &&
  isString(value.command) &&
  optional(value.arguments, Array.isArray);

const isCodeLens = (value: unknown): value is LspCodeLens =>
  isRecord(value) && isRange(value.range) && optional(value.command, isCommand);

/** A code lens as sent, or null when it has no line to sit on or its command cannot be read. */
const parseCodeLens = (value: unknown): LspCodeLens | null => (isCodeLens(value) ? value : null);

/** The lenses of an answer without the malformed ones, each the object the server sent: resolving one sends it back. Null when the answer is no list. */
const parseCodeLenses = (value: unknown): LspCodeLens[] | null =>
  Array.isArray(value) ? value.filter((lens) => isCodeLens(lens)) : null;

// What a server sends for a lens that lists places: a document, a position in it, and the places. The first is VS Code's old name for the second.
const LENS_PLACE_COMMANDS = new Set([
  'editor.action.showReferences',
  'editor.action.peekLocations',
]);

interface LensTargets {
  /** Where the list of places opens from, in the open document; null when the command starts in another file, so the lens's own line is used. */
  anchor: { lineNumber: number; column: number } | null;
  locations: Place[];
}

type Anchor = NonNullable<LensTargets['anchor']>;

/**
 * The places a lens command leads to, or null when it leads nowhere: a placeholder, a count of
 * zero, a command this editor has no way to run, or places it cannot read. PHPantom 1.1.0 starts a lens with one target
 * (a test, a factory, a route) in the target's own file; that file is then the place to go.
 */
function lensTargets(command: LspCommand, documentUri: string): LensTargets | null {
  if (!LENS_PLACE_COMMANDS.has(command.command)) return null;
  const [origin, position, places] = command.arguments ?? [];
  if (typeof origin !== 'string' || !isPosition(position) || !Array.isArray(places)) return null;
  // Why none at all rather than the ones that can be read: the lens's title counts them.
  if (!isListOf(places, isLspLocation)) return null;
  const locations = parseLocations(places);
  if (sameUri(origin, documentUri)) {
    return locations.length > 0
      ? { anchor: { column: position.character + 1, lineNumber: position.line + 1 }, locations }
      : null;
  }
  return {
    anchor: null,
    locations:
      locations.length > 0
        ? locations
        : [{ range: fromLspRange({ end: position, start: position }), uri: origin }],
  };
}

/**
 * Whether to ask for code lenses: when the server offers them, and not in Blade, where PHPantom 1.1.0
 * counts references to something in its compiled view and puts the lens on a line of the template's HTML.
 */
const codeLensWanted = (language: string, capabilities: Record<string, unknown>): boolean =>
  Boolean(capabilities.codeLensProvider) && asksFor(language, 'codeLens');

export { parseCodeLens, parseCodeLenses, lensTargets, codeLensWanted };
export type { Anchor, LspCommand, LspCodeLens };
