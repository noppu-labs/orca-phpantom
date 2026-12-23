// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// The outline PHPantom answers with, checked and copied: the outline provider and the author rows both read it.

import { MAX_OUTLINE_DEPTH } from '../../../../../src/constants/outline.ts';
import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import { isNumber, isString } from './checks.ts';
import { copyRange, isRange } from './positions.ts';

interface SymbolFields {
  name: string;
  detail?: string;
  kind: number;
  children?: LspSymbol[];
  containerName?: string;
}

/** A document symbol, with its ranges, or a symbol information, with its location. */
type LspSymbol = SymbolFields &
  (
    | { range: LspRange; selectionRange: LspRange; location?: undefined }
    | { location: { range: LspRange }; range?: undefined; selectionRange?: undefined }
  );

/** Told how many symbols the worker cut from each outline that arrives; 0 when it arrived whole. */
type NoteOutlineCut = (dropped: number) => void;

function copyOutlineSymbol(value: unknown): LspSymbol | null {
  if (!isRecord(value) || !isString(value.name) || !isNumber(value.kind)) return null;
  const fields: SymbolFields = {
    kind: value.kind,
    name: value.name,
    ...(isString(value.detail) ? { detail: value.detail } : {}),
    ...(isString(value.containerName) ? { containerName: value.containerName } : {}),
  };
  if (isRange(value.range) && isRange(value.selectionRange)) {
    return {
      ...fields,
      range: copyRange(value.range),
      selectionRange: copyRange(value.selectionRange),
    };
  }
  if (isRecord(value.location) && isRange(value.location.range)) {
    return { ...fields, location: { range: copyRange(value.location.range) } };
  }
  return null;
}

/**
 * The outline as a list of checked symbols, or null when the answer is not a list.
 * A symbol that is not well formed is left out with its children and the rest stay: an outline is a convenience, and one odd symbol must not blank the whole outline and every author row.
 * Children nested deeper than MAX_OUTLINE_DEPTH are left out too, so later walks of the tree cannot run away.
 * The symbols are copies holding only the fields read.
 */
function outlineSymbols(value: unknown): LspSymbol[] | null {
  if (!Array.isArray(value)) return null;
  const roots: LspSymbol[] = [];
  const pending: { items: unknown[]; into: LspSymbol[]; depth: number }[] = [
    { depth: 1, into: roots, items: value },
  ];
  for (let work = pending.pop(); work; work = pending.pop()) {
    for (const item of work.items) {
      const symbol = copyOutlineSymbol(item);
      if (!symbol) continue;
      work.into.push(symbol);
      if (isRecord(item) && Array.isArray(item.children) && work.depth < MAX_OUTLINE_DEPTH) {
        symbol.children = [];
        pending.push({ depth: work.depth + 1, into: symbol.children, items: item.children });
      }
    }
  }
  return roots;
}

export { outlineSymbols };
export type { LspSymbol, NoteOutlineCut };
