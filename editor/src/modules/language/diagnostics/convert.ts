// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Diagnostics as Monaco markers.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import { hasText, isAbsent, isListOf, isNumber, isString, optional } from '../lsp/checks.ts';
import { fromLspRange, isRange, type MonacoRange } from '../lsp/positions.ts';

// LSP's DiagnosticSeverity (1 is error) and Monaco's MarkerSeverity.
const LSP_WARNING = 2;
const LSP_INFORMATION = 3;
const LSP_HINT = 4;
const MARKER_ERROR = 8;
const MARKER_WARNING = 4;
const MARKER_INFO = 2;
const MARKER_HINT = 1;

/** LSP severity (1 error ... 4 hint) as Monaco's MarkerSeverity (8, 4, 2, 1). */
function markerSeverity(severity: number | null | undefined): number {
  if (isAbsent(severity)) return MARKER_ERROR;
  switch (severity) {
    case LSP_WARNING: {
      return MARKER_WARNING;
    }
    case LSP_INFORMATION: {
      return MARKER_INFO;
    }
    case LSP_HINT: {
      return MARKER_HINT;
    }
    default: {
      return MARKER_ERROR;
    }
  }
}

interface LspDiagnostic {
  range: LspRange;
  severity?: number | null;
  code?: string | number | { value: string | number } | null;
  source?: string | null;
  message: string;
  tags?: number[] | null;
}

const isCodeValue = (value: unknown): boolean => isString(value) || isNumber(value);

const isDiagnostic = (value: unknown): value is LspDiagnostic =>
  isRecord(value) &&
  isRange(value.range) &&
  isString(value.message) &&
  optional(value.severity, isNumber) &&
  optional(value.code, (code) => isCodeValue(isRecord(code) ? code.value : code)) &&
  optional(value.source, isString) &&
  optional(value.tags, (tags) => isListOf(tags, isNumber));

/** The diagnostics without the malformed ones, each the object the server sent: a code action request sends them back. */
const parseDiagnostics = (list: unknown[]): LspDiagnostic[] =>
  list.filter((item) => isDiagnostic(item));

/** A diagnostic as a Monaco marker. Tags (unnecessary code, deprecated) use the same numbers in both. */
function toMarker(diagnostic: LspDiagnostic): MonacoRange & {
  severity: number;
  message: string;
  code?: string;
  source?: string;
  tags?: number[];
} {
  const { source, tags } = diagnostic;
  const code = isRecord(diagnostic.code) ? diagnostic.code.value : diagnostic.code;
  return {
    ...fromLspRange(diagnostic.range),
    message: diagnostic.message,
    severity: markerSeverity(diagnostic.severity),
    ...(isAbsent(code) ? {} : { code: String(code) }),
    ...(hasText(source) ? { source } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
  };
}

export { markerSeverity, parseDiagnostics, toMarker };
export type { LspDiagnostic };
