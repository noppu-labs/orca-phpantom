// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Diagnostics as Monaco markers.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { fromLspRange, type MonacoRange } from '../lsp/positions.ts';

// LSP's DiagnosticSeverity (1 is error) and Monaco's MarkerSeverity.
const LSP_WARNING = 2;
const LSP_INFORMATION = 3;
const LSP_HINT = 4;
const MARKER_ERROR = 8;
const MARKER_WARNING = 4;
const MARKER_INFO = 2;
const MARKER_HINT = 1;

/** LSP severity (1 error ... 4 hint) as Monaco's MarkerSeverity (8, 4, 2, 1). */
function markerSeverity(severity: number | undefined): number {
  if (severity === undefined) return MARKER_ERROR;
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
  severity?: number;
  code?: string | number | { value: string | number };
  source?: string;
  message: string;
  tags?: number[];
}

/** Whether every diagnostic in `list` is an object; the list itself is kept as sent, never copied. */
const isDiagnosticList = (list: unknown[]): list is LspDiagnostic[] =>
  list.every((item) => isRecord(item));

/** A diagnostic as a Monaco marker. Tags (unnecessary code, deprecated) use the same numbers in both. */
function toMarker(diagnostic: LspDiagnostic): MonacoRange & {
  severity: number;
  message: string;
  code?: string;
  source?: string;
  tags?: number[];
} {
  const code = typeof diagnostic.code === 'object' ? diagnostic.code.value : diagnostic.code;
  return {
    ...fromLspRange(diagnostic.range),
    message: diagnostic.message,
    severity: markerSeverity(diagnostic.severity),
    ...(code === undefined ? {} : { code: String(code) }),
    // Why isTruthy: a server may send null where LSP leaves a field out, and null is left out too.
    ...(isTruthy(diagnostic.source) ? { source: diagnostic.source } : {}),
    ...(isTruthy(diagnostic.tags?.length) ? { tags: diagnostic.tags } : {}),
  };
}

export { markerSeverity, isDiagnosticList, toMarker };
export type { LspDiagnostic };
