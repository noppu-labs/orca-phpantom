// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// LSP's text edits in Monaco's shape.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import type { LspRange } from '../../../../../src/protocol.ts';
import { fromLspRange, type MonacoRange } from './positions.ts';

interface LspTextEdit {
  range: LspRange;
  newText: string;
}

const toMonacoEdit = (edit: LspTextEdit): { range: MonacoRange; text: string } => ({
  range: fromLspRange(edit.range),
  text: edit.newText,
});

const isTextEditList = (value: unknown): value is LspTextEdit[] => Array.isArray(value);

export { toMonacoEdit, isTextEditList };
export type { LspTextEdit };
