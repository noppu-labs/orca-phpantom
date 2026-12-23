// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// The outline PHPantom answers with, checked and copied: the outline provider and the author rows both read it.

import { MAX_OUTLINE_DEPTH } from '../../../../../src/constants/outline.ts';
import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import { copyRange, isRange } from './positions.ts';

interface LspSymbol {
  name: string;
  detail?: string;
  kind: number;
  range?: LspRange;
  selectionRange?: LspRange;
  location?: { range: LspRange };
  children?: LspSymbol[];
  containerName?: string;
}

/** Told how many symbols the worker cut from each outline that arrives; 0 when it arrived whole. */
type NoteOutlineCut = (dropped: number) => void;

function copyOutlineSymbol(value: unknown): LspSymbol | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null;
  const { kind } = value;
  if (typeof kind !== 'number' || !Number.isFinite(kind)) return null;
  const symbol: LspSymbol = { kind, name: value.name };
  if (typeof value.detail === 'string') symbol.detail = value.detail;
  if (typeof value.containerName === 'string') symbol.containerName = value.containerName;
  if (isRange(value.range) && isRange(value.selectionRange)) {
    symbol.range = copyRange(value.range);
    symbol.selectionRange = copyRange(value.selectionRange);
  } else if (isRecord(value.location) && isRange(value.location.range)) {
    symbol.location = { range: copyRange(value.location.range) };
  } else {
    return null;
  }
  return symbol;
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
