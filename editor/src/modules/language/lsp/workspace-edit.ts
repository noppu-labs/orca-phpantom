// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Workspace edits: what they change in the open document, and how many other files they reach.

import { isRecord } from '../../../../../src/utils/json.ts';
import { uriKey } from '../../../../../src/utils/uri.ts';
import { isAbsent, isListOf, isString, optional } from './checks.ts';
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

/**
 * The edits of each file by its `uriKey`, since a server may spell one file's URI two ways, and how many
 * files are created, renamed or deleted. LSP sends an edit as `documentChanges` or as `changes`; where
 * both hold something they say the same, and the first is the one to read.
 */
function editsByFile({ changes, documentChanges }: LspWorkspaceEdit): {
  byFile: Map<string, LspTextEdit[]>;
  fileOperations: number;
} {
  const byFile = new Map<string, LspTextEdit[]>();
  const add = (uri: string, edits: LspTextEdit[]): void => {
    const key = uriKey(uri);
    byFile.set(key, [...(byFile.get(key) ?? []), ...edits]);
  };
  let fileOperations = 0;
  if (isAbsent(documentChanges) || documentChanges.length === 0) {
    for (const [uri, edits] of Object.entries(changes ?? {})) add(uri, edits);
    return { byFile, fileOperations };
  }
  for (const change of documentChanges) {
    if ('textDocument' in change) add(change.textDocument.uri, change.edits);
    else fileOperations += 1;
  }
  return { byFile, fileOperations };
}

/** Splits a workspace edit into edits for the open document and the number of other files it touches. */
function splitWorkspaceEdit(
  edit: LspWorkspaceEdit,
  documentUri: string
): { own: { range: MonacoRange; text: string }[]; otherFiles: number } {
  const { byFile, fileOperations } = editsByFile(edit);
  const ownKey = uriKey(documentUri);
  const own = documentUri === '' ? [] : (byFile.get(ownKey) ?? []);
  byFile.delete(ownKey);
  return {
    // A file created, renamed or deleted is another file, whatever its name.
    otherFiles: byFile.size + fileOperations,
    own: own.map((textEdit) => toMonacoEdit(textEdit)),
  };
}

export { EDIT_NOTE, parseWorkspaceEdit, splitWorkspaceEdit };
export type { LspWorkspaceEdit };
