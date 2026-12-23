// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Code actions as Monaco takes them, and the diagnostics a request for them sends back.

import type { LspPosition, LspRange } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { hasText, isString, optional } from '../lsp/checks.ts';
import type { MonacoRange } from '../lsp/positions.ts';
import {
  parseWorkspaceEdit,
  splitWorkspaceEdit,
  type LspWorkspaceEdit,
} from '../lsp/workspace-edit.ts';

interface MonacoWorkspaceEdit {
  edits: {
    resource: string;
    textEdit: { range: MonacoRange; text: string };
    versionId: number | undefined;
  }[];
}

interface LspCodeAction {
  title: string;
  kind?: string | null;
  edit?: LspWorkspaceEdit | null;
  disabled?: { reason?: string | null } | null;
  // A flag, read by its truthiness, and two fields whose contents only the server reads: none of them is checked.
  isPreferred?: unknown;
  data?: unknown;
  command?: unknown;
}

/** What Monaco shows of an action, and what a click on it needs. */
type OfferedAction = {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  disabled?: string;
  /** How many other files its edit changes; 0 while the edit is still to be resolved. */
  otherFiles: number;
} & ({ needsResolve: true; edit?: undefined } | { needsResolve: false; edit: MonacoWorkspaceEdit });

const isCodeAction = (value: unknown): value is LspCodeAction =>
  isRecord(value) &&
  isString(value.title) &&
  optional(value.kind, isString) &&
  optional(value.edit, (edit) => parseWorkspaceEdit(edit) !== null) &&
  optional(value.disabled, (disabled) => isRecord(disabled) && optional(disabled.reason, isString));

/** A code action as sent, or null when any part of it is malformed, its edit included. */
const parseCodeAction = (value: unknown): LspCodeAction | null =>
  isCodeAction(value) ? value : null;

/** The actions of an answer without the malformed ones, each the object the server sent: resolving one sends it back. Null when the answer is no list. */
const parseCodeActions = (value: unknown): LspCodeAction[] | null =>
  Array.isArray(value) ? value.filter((action) => isCodeAction(action)) : null;

/**
 * A code action as Monaco takes it, with its edits to the open document pointed at the editor's model.
 * PHPantom sends some actions with their `edit`, and others with `data` only: the edit of those comes from
 * `codeAction/resolve`. A bare command (no edit, no data) is null: the server's commands mean nothing to
 * Monaco. `versionId` is the model version the action was computed against: Monaco refuses the edit once
 * the model has moved.
 */
function toCodeAction(
  action: LspCodeAction,
  documentUri: string,
  modelUri: string,
  versionId?: number
): OfferedAction | null {
  const reason = action.disabled?.reason;
  const shown = {
    title: action.title,
    ...(hasText(action.kind) ? { kind: action.kind } : {}),
    ...(isTruthy(action.isPreferred) ? { isPreferred: true } : {}),
    ...(hasText(reason) ? { disabled: reason } : {}),
  };
  if (!action.edit) {
    // Why not isAbsent: a null `data` is data, and only the server knows what it means.
    return action.data === undefined ? null : { ...shown, needsResolve: true, otherFiles: 0 };
  }
  const { otherFiles, own } = splitWorkspaceEdit(action.edit, documentUri);
  const edits = own.map((textEdit) => ({ resource: modelUri, textEdit, versionId }));
  return { ...shown, edit: { edits }, needsResolve: false, otherFiles };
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

export { parseCodeAction, parseCodeActions, toCodeAction, diagnosticsTouching };
export type { MonacoWorkspaceEdit, LspCodeAction };
