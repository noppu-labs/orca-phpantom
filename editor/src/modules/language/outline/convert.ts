// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// The outline in Monaco's shape.

import { fromLspRange, type MonacoRange } from '../lsp/positions.ts';
import type { LspSymbol } from '../lsp/symbols.ts';

interface MonacoDocumentSymbol {
  name: string;
  detail: string;
  kind: number;
  range: MonacoRange;
  selectionRange: MonacoRange;
  tags: never[];
  children?: MonacoDocumentSymbol[];
}

/** Document symbols (tree or flat list) in Monaco's shape. LSP's symbol kinds are Monaco's plus one. */
function toDocumentSymbols(symbols: LspSymbol[] | null | undefined): MonacoDocumentSymbol[] {
  return (symbols ?? []).map((symbol) => {
    const range = fromLspRange(
      symbol.range ??
        symbol.location?.range ?? {
          end: { character: 0, line: 0 },
          start: { character: 0, line: 0 },
        }
    );
    return {
      detail: symbol.detail ?? symbol.containerName ?? '',
      kind: Math.max(0, symbol.kind - 1),
      name: symbol.name,
      range,
      selectionRange: symbol.selectionRange ? fromLspRange(symbol.selectionRange) : range,
      tags: [],
      ...(symbol.children ? { children: toDocumentSymbols(symbol.children) } : {}),
    };
  });
}

export { toDocumentSymbols };
