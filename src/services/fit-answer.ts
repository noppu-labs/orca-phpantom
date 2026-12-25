import type { PluginRequests } from 'orca';

import { ORCA_NUMBER_BYTES, ORCA_SLOT_BYTES } from '../constants/orca-measure.ts';
import { MAX_OUTLINE_DEPTH } from '../constants/outline.ts';
import { BYTES_PER_KIB } from '../constants/units.ts';
import { isRecord } from '../utils/json.ts';
import { fitsIn, leadingThatFit, orcaSize } from '../utils/size.ts';
import { countSymbols, cutOutline, outlineDepth } from './outline-cut.ts';

// Orca takes an answer of at most 1 MiB and 10,000 objects by its own measure (see size.ts); this leaves room for what the measure may miss.
const ANSWER_LIMIT_KIB = 900;
const ANSWER_LIMIT = { bytes: ANSWER_LIMIT_KIB * BYTES_PER_KIB, objects: 9000 };
// Lists whose leading items are still a useful answer. Never edits: half a formatting is a broken file.
const CUTTABLE_LISTS = new Set([
  'textDocument/references',
  'textDocument/definition',
  'textDocument/declaration',
  'textDocument/typeDefinition',
  'textDocument/implementation',
  'textDocument/documentHighlight',
  'textDocument/inlayHint',
  'textDocument/codeAction',
  'textDocument/codeLens',
]);
// Where a code lens command carries the places it leads to: `editor.action.showReferences` takes a document, a position and these.
const LENS_PLACES_ARGUMENT = 2;
// A full semantic tokens answer gives five numbers per token.
const NUMBERS_PER_TOKEN = 5;

/**
 * A resolved code lens with the places its command lists cut to the leading ones Orca accepts, or
 * null when it lists none. The title keeps the full count.
 */
function cutLensPlaces(lens: unknown): { result: unknown; truncated: number } | null {
  const command = isRecord(lens) ? lens.command : undefined;
  const listed: unknown = isRecord(command) ? command.arguments : undefined;
  if (!isRecord(lens) || !isRecord(command) || !Array.isArray(listed)) return null;
  const args: unknown[] = listed;
  const places = args[LENS_PLACES_ARGUMENT];
  if (!Array.isArray(places)) return null;
  const withPlaces = (kept: unknown[]): unknown => ({
    ...lens,
    command: {
      ...command,
      arguments: args.map((argument, index) => (index === LENS_PLACES_ARGUMENT ? kept : argument)),
    },
  });
  const kept = leadingThatFit<unknown>(
    places,
    orcaSize({ result: withPlaces([]), truncated: places.length }),
    ANSWER_LIMIT
  );
  return { result: withPlaces(kept), truncated: places.length - kept.length };
}

const fitsAnswer = (value: unknown): boolean => fitsIn(orcaSize(value), ANSWER_LIMIT);

/** The answer as Orca will take it: a list cut to its leading items when it would be refused whole. */
function fitAnswer(method: string, result: unknown): PluginRequests['phpantom.request']['output'] {
  // Why depth as well as size: Orca refuses a message nested too deep, however small it is.
  const tooDeep =
    method === 'textDocument/documentSymbol' &&
    Array.isArray(result) &&
    outlineDepth(result) > MAX_OUTLINE_DEPTH;
  if (!tooDeep && fitsAnswer({ result })) {
    return { result };
  }
  if (method === 'textDocument/completion') {
    let items: unknown;
    if (Array.isArray(result)) items = result;
    else if (isRecord(result)) ({ items } = result);
    if (Array.isArray(items)) {
      const shell = isRecord(result) ? result : {};
      const kept = leadingThatFit(
        items,
        orcaSize({ result: { ...shell, isIncomplete: true, items: [] } }),
        ANSWER_LIMIT
      );
      return { result: { ...shell, isIncomplete: true, items: kept } };
    }
  }
  if (method === 'textDocument/documentSymbol' && Array.isArray(result)) {
    // Why not the leading top-level items: an outline is a tree, and one class holding every method is a single item.
    const { kept, dropped } = cutOutline(
      result,
      orcaSize({ result: [], truncated: countSymbols(result) }),
      ANSWER_LIMIT
    );
    return { result: kept, truncated: dropped };
  }
  if (CUTTABLE_LISTS.has(method) && Array.isArray(result)) {
    // Why measure with the full count: a number is 8 bytes to Orca whatever its value.
    const kept = leadingThatFit(
      result,
      orcaSize({ result: [], truncated: result.length }),
      ANSWER_LIMIT
    );
    return { result: kept, truncated: result.length - kept.length };
  }
  if (method === 'codeLens/resolve') {
    const cut = cutLensPlaces(result);
    if (cut) return cut;
  }
  const tokens =
    method === 'textDocument/semanticTokens/full' && isRecord(result) ? result.data : undefined;
  if (isRecord(result) && Array.isArray(tokens)) {
    // Why whole tokens: `data` is five numbers per token, each relative to the one before, so a leading run of whole tokens is still correct colouring; a number is 8 bytes plus 4 for its slot in the array.
    const shell = orcaSize({ result: { ...result, data: [] } });
    const room = Math.floor(
      (ANSWER_LIMIT.bytes - shell.bytes) / (ORCA_NUMBER_BYTES + ORCA_SLOT_BYTES)
    );
    const count = Math.max(
      0,
      Math.min(tokens.length, room) - (Math.min(tokens.length, room) % NUMBERS_PER_TOKEN)
    );
    return { result: { ...result, data: tokens.slice(0, count) } };
  }
  return { error: 'too_large' };
}

export { ANSWER_LIMIT, CUTTABLE_LISTS, cutLensPlaces, fitAnswer, fitsAnswer };
