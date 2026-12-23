// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Workspace edits: what they change in the open document, and how many other files they reach.

import { isRecord } from '../../../../../src/utils/json.ts';
import { sameUri } from '../../../../../src/utils/uri.ts';
import { isListOf, isString, optional } from './checks.ts';
import type { MonacoRange } from './positions.ts';
import { isTextEditList, toMonacoEdit, type LspTextEdit } from './text-edits.ts';

/** The page note for an edit that was not made: a rename or a fix that reaches other files, or came too late. */
const EDIT_NOTE = 'phpantom-edit';

/** A file created, renamed or deleted. Only that there is one matters here, so its other fields are left out. */
interface LspFileOperation {
  kind: 'create' | 'rename' | 'delete';
}

interface LspWorkspaceEdit {
  changes?: Record<string, LspTextEdit[]> | null;
  documentChanges?:
    | ({ textDocument: { uri: string }; edits: LspTextEdit[] } | LspFileOperation)[]
    | null;
}

const FILE_OPERATIONS: ReadonlySet<unknown> = new Set<LspFileOperation['kind']>([
  'create',
  'rename',
  'delete',
]);

const isDocumentChange = (value: unknown): boolean => {
  if (!isRecord(value)) return false;
  if (!('textDocument' in value)) return FILE_OPERATIONS.has(value.kind);
  return (
    isRecord(value.textDocument) && isString(value.textDocument.uri) && isTextEditList(value.edits)
  );
};

const isWorkspaceEdit = (value: unknown): value is LspWorkspaceEdit =>
  isRecord(value) &&
  optional(
    value.changes,
    (changes) => isRecord(changes) && isListOf(Object.values(changes), isTextEditList)
  ) &&
  optional(value.documentChanges, (changes) => isListOf(changes, isDocumentChange));

/** A workspace edit as sent, or null when any part of it is malformed: half an edit would damage the file. */
const parseWorkspaceEdit = (value: unknown): LspWorkspaceEdit | null =>
  isWorkspaceEdit(value) ? value : null;

/** Splits a workspace edit into edits for the open document and the number of other files it touches. */
function splitWorkspaceEdit(
  edit: LspWorkspaceEdit | null | undefined,
  documentUri: string
): { own: { range: MonacoRange; text: string }[]; otherFiles: number } {
  const byUri = new Map<string, LspTextEdit[]>();
  let fileOperations = 0;
  for (const [uri, edits] of Object.entries(edit?.changes ?? {})) {
    byUri.set(uri, [...(byUri.get(uri) ?? []), ...edits]);
  }
  for (const change of edit?.documentChanges ?? []) {
    // A file created, renamed or deleted is another file, whatever its name.
    if (!('textDocument' in change)) {
      fileOperations += 1;
      continue;
    }
    byUri.set(change.textDocument.uri, [
      ...(byUri.get(change.textDocument.uri) ?? []),
      ...change.edits,
    ]);
  }
  const ownKey = [...byUri.keys()].find((uri) => sameUri(uri, documentUri));
  const own = ownKey === undefined || ownKey === '' ? [] : (byUri.get(ownKey) ?? []);
  const otherFiles =
    [...byUri.keys()].filter((uri) => !sameUri(uri, documentUri)).length + fileOperations;
  return { otherFiles, own: own.map((textEdit) => toMonacoEdit(textEdit)) };
}

export { EDIT_NOTE, parseWorkspaceEdit, splitWorkspaceEdit };
export type { LspWorkspaceEdit };
