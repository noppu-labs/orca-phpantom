// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Positions and ranges between the Language Server Protocol and Monaco. Pure data in, pure data out, like every conversion here, so Node can test them.

import type { LspContentChange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';

interface LspPosition {
  line: number;
  character: number;
}

interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

interface MonacoRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

// LSP positions count from 0 and Monaco's from 1; both measure columns in UTF-16 code units.
const toLspPosition = (position: { lineNumber: number; column: number }): LspPosition => ({
  character: position.column - 1,
  line: position.lineNumber - 1,
});

const fromLspRange = (range: LspRange): MonacoRange => ({
  endColumn: range.end.character + 1,
  endLineNumber: range.end.line + 1,
  startColumn: range.start.character + 1,
  startLineNumber: range.start.line + 1,
});

const toLspRange = (range: MonacoRange): LspRange => ({
  end: { character: range.endColumn - 1, line: range.endLineNumber - 1 },
  start: { character: range.startColumn - 1, line: range.startLineNumber - 1 },
});

/** One of Monaco's content changes as an LSP incremental change; Monaco's ranges are against the text before it. */
const toLspContentChange = (change: {
  range: MonacoRange;
  text: string;
}): Extract<LspContentChange, { range: unknown }> => ({
  range: toLspRange(change.range),
  text: change.text,
});

// LSP positions are `uinteger`s; a negative, fractional or infinite one would send a walk over lines off for good.
const isLine = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

const isPosition = (value: unknown): value is LspPosition =>
  isRecord(value) && isLine(value.line) && isLine(value.character);

const copyRange = ({ start, end }: LspRange): LspRange => ({
  end: { character: end.character, line: end.line },
  start: { character: start.character, line: start.line },
});

const isRange = (value: unknown): value is LspRange =>
  isRecord(value) && isPosition(value.start) && isPosition(value.end);

export {
  toLspPosition,
  fromLspRange,
  toLspRange,
  toLspContentChange,
  isPosition,
  copyRange,
  isRange,
};
export type { LspPosition, LspRange, MonacoRange };
