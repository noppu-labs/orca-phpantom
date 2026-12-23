// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Semantic tokens as Monaco takes them, and the legend that names them.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';

interface LspSemanticTokens {
  data: number[];
  resultId?: string;
}

const isSemanticTokens = (value: unknown): value is LspSemanticTokens =>
  isRecord(value) && Array.isArray(value.data);

/** A full semantic tokens answer as Monaco takes it; null when there is none. */
function toSemanticTokens(result: unknown): { data: Uint32Array; resultId?: string } | null {
  if (!isSemanticTokens(result)) {
    return null;
  }
  return {
    data: Uint32Array.from(result.data),
    ...(isTruthy(result.resultId) ? { resultId: result.resultId } : {}),
  };
}

interface SemanticTokensLegend {
  tokenTypes: string[];
  tokenModifiers: string[];
}

const isSemanticTokensLegend = (value: unknown): value is SemanticTokensLegend => isRecord(value);

export { toSemanticTokens, isSemanticTokensLegend };
