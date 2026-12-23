// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Code actions as Monaco takes them, and the diagnostics a request for them sends back.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import type { LspPosition, LspRange } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import type { MonacoRange } from '../lsp/positions.ts';
import { splitWorkspaceEdit, type LspWorkspaceEdit } from '../lsp/workspace-edit.ts';

interface MonacoWorkspaceEdit {
  edits: {
    resource: string;
    textEdit: { range: MonacoRange; text: string };
    versionId: number | undefined;
  }[];
}

interface LspCodeAction {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  edit?: LspWorkspaceEdit;
  data?: unknown;
  command?: unknown;
  disabled?: { reason: string };
}

const isCodeAction = (value: unknown): value is LspCodeAction => isRecord(value);

const isCodeActionList = (value: unknown): value is LspCodeAction[] => Array.isArray(value);

/**
 * A code action as Monaco takes it, with its edits to the open document pointed at the editor's model.
 * PHPantom sends its actions with `data` and no `edit`; the edit comes from `codeAction/resolve`. A bare
 * command (no edit, no data) is null: the server's commands mean nothing to Monaco. `versionId` is the
 * model version the action was computed against: Monaco refuses the edit once the model has moved.
 */
function toCodeAction(
  action: LspCodeAction,
  documentUri: string,
  modelUri: string,
  versionId?: number
): {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  disabled?: string;
  edit?: MonacoWorkspaceEdit;
  needsResolve: boolean;
  otherFiles: number;
} | null {
  if (!action.edit && action.data === undefined) {
    return null;
  }
  const split = action.edit ? splitWorkspaceEdit(action.edit, documentUri) : null;
  const edit: MonacoWorkspaceEdit | undefined = split
    ? { edits: split.own.map((textEdit) => ({ resource: modelUri, textEdit, versionId })) }
    : undefined;
  const reason = action.disabled?.reason;
  return {
    title: action.title,
    ...(isTruthy(action.kind) ? { kind: action.kind } : {}),
    ...(isTruthy(action.isPreferred) ? { isPreferred: true } : {}),
    ...(isTruthy(reason) ? { disabled: reason } : {}),
    ...(edit ? { edit } : {}),
    needsResolve: !action.edit,
    otherFiles: split?.otherFiles ?? 0,
  };
}

const before = (left: LspPosition, right: LspPosition): boolean =>
  left.line < right.line || (left.line === right.line && left.character < right.character);

/** The diagnostics that overlap or touch `range`, untouched: a code action request sends them back as sent. */
function diagnosticsTouching<Diagnostic extends { range: LspRange }>(
  diagnostics: Diagnostic[],
  range: LspRange
): Diagnostic[] {
  return diagnostics.filter(
    (diagnostic) =>
      !before(diagnostic.range.end, range.start) && !before(range.end, diagnostic.range.start)
  );
}

export { isCodeAction, isCodeActionList, toCodeAction, diagnosticsTouching };
export type { MonacoWorkspaceEdit, LspCodeAction };
