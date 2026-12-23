// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Semantic tokens as Monaco takes them, and the legend that names them.

import { isRecord } from '../../../../../src/utils/json.ts';
import { hasText, isListOf, isString, optional } from '../lsp/checks.ts';

interface LspSemanticTokens {
  data: number[];
  resultId?: string | null;
}

/** LSP sends five numbers for each token. */
const NUMBERS_PER_TOKEN = 5;

const isWhole = (value: unknown): boolean => Number.isInteger(value) && Number(value) >= 0;

const isSemanticTokens = (value: unknown): value is LspSemanticTokens =>
  isRecord(value) &&
  Array.isArray(value.data) &&
  value.data.length % NUMBERS_PER_TOKEN === 0 &&
  isListOf(value.data, isWhole) &&
  optional(value.resultId, isString);

/** Semantic tokens as sent, or null when the answer is none or any part of it is malformed. Each token counts from the one before, so one cannot be left out. */
const parseSemanticTokens = (value: unknown): LspSemanticTokens | null =>
  isSemanticTokens(value) ? value : null;

/** Semantic tokens as Monaco takes them. */
const toSemanticTokens = ({
  data,
  resultId,
}: LspSemanticTokens): { data: Uint32Array; resultId?: string } => ({
  data: Uint32Array.from(data),
  ...(hasText(resultId) ? { resultId } : {}),
});

interface SemanticTokensLegend {
  tokenTypes: string[];
  tokenModifiers: string[];
}

const isLegend = (value: unknown): value is SemanticTokensLegend =>
  isRecord(value) &&
  isListOf(value.tokenTypes, isString) &&
  isListOf(value.tokenModifiers, isString);

/** The names the tokens' numbers stand for, as sent, or null when they cannot be read. */
const parseLegend = (value: unknown): SemanticTokensLegend | null =>
  isLegend(value) ? value : null;

export { parseLegend, parseSemanticTokens, toSemanticTokens };
