// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// LSP's text edits in Monaco's shape.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import { isListOf, isString } from './checks.ts';
import { fromLspRange, isRange, type MonacoRange } from './positions.ts';

interface LspTextEdit {
  range: LspRange;
  newText: string;
}

const toMonacoEdit = (edit: LspTextEdit): { range: MonacoRange; text: string } => ({
  range: fromLspRange(edit.range),
  text: edit.newText,
});

const isTextEdit = (value: unknown): value is LspTextEdit =>
  isRecord(value) && isString(value.newText) && isRange(value.range);

/** Whether every entry can be applied. All or nothing: part of a list of edits would damage the file. */
const isTextEditList = (value: unknown): value is LspTextEdit[] => isListOf(value, isTextEdit);

export { toMonacoEdit, isTextEditList };
export type { LspTextEdit };
