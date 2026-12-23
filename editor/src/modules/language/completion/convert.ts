// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Completion answers in Monaco's shape.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { hasText, isAbsent, isListOf, isNumber, isString, optional } from '../lsp/checks.ts';
import { isLspText, markdownValue, type LspText } from '../lsp/markdown.ts';
import { fromLspRange, isRange, type MonacoRange } from '../lsp/positions.ts';
import { isTextEditList, toMonacoEdit, type LspTextEdit } from '../lsp/text-edits.ts';

const COMPLETION_KIND_NAMES = {
  1: 'Text',
  2: 'Method',
  3: 'Function',
  4: 'Constructor',
  5: 'Field',
  6: 'Variable',
  7: 'Class',
  8: 'Interface',
  9: 'Module',
  10: 'Property',
  11: 'Unit',
  12: 'Value',
  13: 'Enum',
  14: 'Keyword',
  15: 'Snippet',
  16: 'Color',
  17: 'File',
  18: 'Reference',
  19: 'Folder',
  20: 'EnumMember',
  21: 'Constant',
  22: 'Struct',
  23: 'Event',
  24: 'Operator',
  25: 'TypeParameter',
} as const;

type CompletionKindName = (typeof COMPLETION_KIND_NAMES)[keyof typeof COMPLETION_KIND_NAMES];

const completionKindNames: Partial<Record<number, CompletionKindName>> = COMPLETION_KIND_NAMES;

/** The name of Monaco's CompletionItemKind member for an LSP kind. */
const completionKindName = (kind: number | null | undefined): CompletionKindName =>
  completionKindNames[kind ?? 1] ?? 'Text';

interface LspCompletionDetails {
  detail?: string | null;
  documentation?: LspText | null;
  additionalTextEdits?: LspTextEdit[] | null;
}

/** A completion's edit: a plain text edit, or LSP's insert and replace ranges. */
type LspCompletionEdit =
  | LspTextEdit
  | { newText: string; range?: null; insert: LspRange; replace: LspRange };

interface LspCompletionItem extends LspCompletionDetails {
  label: string;
  labelDetails?: { detail?: string | null; description?: string | null } | null;
  kind?: number | null;
  textEdit?: LspCompletionEdit | null;
  insertText?: string | null;
  insertTextFormat?: number | null;
  filterText?: string | null;
  sortText?: string | null;
  commitCharacters?: string[] | null;
  tags?: number[] | null;
  // Flags are read by their truthiness, so they are never checked.
  preselect?: unknown;
  deprecated?: unknown;
}

interface LspCompletion {
  items: LspCompletionItem[];
  /** Whether typing on should ask again rather than narrow this list. */
  incomplete: boolean;
}

const isCompletionDetails = (value: unknown): value is LspCompletionDetails =>
  isRecord(value) &&
  optional(value.detail, isString) &&
  optional(value.documentation, isLspText) &&
  optional(value.additionalTextEdits, isTextEditList);

const isCompletionEdit = (value: unknown): value is LspCompletionEdit =>
  isRecord(value) &&
  isString(value.newText) &&
  (isAbsent(value.range) ? isRange(value.insert) && isRange(value.replace) : isRange(value.range));

const isLabelDetails = (value: unknown): boolean =>
  isRecord(value) && optional(value.detail, isString) && optional(value.description, isString);

const isCompletionItem = (value: unknown): value is LspCompletionItem =>
  isRecord(value) &&
  isString(value.label) &&
  isCompletionDetails(value) &&
  optional(value.labelDetails, isLabelDetails) &&
  optional(value.kind, isNumber) &&
  optional(value.textEdit, isCompletionEdit) &&
  optional(value.insertText, isString) &&
  optional(value.insertTextFormat, isNumber) &&
  optional(value.filterText, isString) &&
  optional(value.sortText, isString) &&
  optional(value.commitCharacters, (characters) => isListOf(characters, isString)) &&
  optional(value.tags, (tags) => isListOf(tags, isNumber));

/**
 * A completion answer, from a bare list or a CompletionList; null when it is neither.
 * A malformed item is left out and the rest stay, each the object the server sent: resolving one sends it back.
 */
function parseCompletion(value: unknown): LspCompletion | null {
  const list = isRecord(value) ? value.items : value;
  if (!Array.isArray(list)) return null;
  return {
    incomplete: isRecord(value) && isTruthy(value.isIncomplete),
    items: list.filter((item) => isCompletionItem(item)),
  };
}

/** What the server adds to an item it resolved, or null when the answer is none or any part of it is malformed. */
const parseCompletionDetails = (value: unknown): LspCompletionDetails | null =>
  isCompletionDetails(value) ? value : null;

/**
 * What a server fills in when asked to resolve a completion item: the documentation, a detail line and,
 * above all, the edits that go with picking it (the import that makes a symbol from another file usable).
 * Only what the server gave is returned, so nothing already known is overwritten with nothing.
 */
function completionDetails(resolved: LspCompletionDetails): {
  detail?: string;
  documentation?: { value: string };
  additionalTextEdits?: { range: MonacoRange; text: string }[];
} {
  const documentation = markdownValue(resolved.documentation);
  const edits = resolved.additionalTextEdits ?? [];
  return {
    ...(hasText(resolved.detail) ? { detail: resolved.detail } : {}),
    ...(documentation ? { documentation } : {}),
    ...(edits.length > 0 ? { additionalTextEdits: edits.map((edit) => toMonacoEdit(edit)) } : {}),
  };
}

/** Where a completion's edit goes: its one range, or the ranges to insert at and to replace. */
const completionRange = (
  edit: LspCompletionEdit
): MonacoRange | { insert: MonacoRange; replace: MonacoRange } =>
  edit.range
    ? fromLspRange(edit.range)
    : { insert: fromLspRange(edit.insert), replace: fromLspRange(edit.replace) };

/** A completion label, with PHPantom's signature (`detail`) and class (`description`) when it sent them. */
function toCompletionLabel(
  item: Pick<LspCompletionItem, 'label' | 'labelDetails'>
): string | { label: string; detail?: string; description?: string } {
  const { detail, description } = item.labelDetails ?? {};
  if (!hasText(detail) && !hasText(description)) {
    return item.label;
  }
  return {
    label: item.label,
    ...(hasText(detail) ? { detail } : {}),
    ...(hasText(description) ? { description } : {}),
  };
}

// Why: PHPantom 1.1.0 completes a Twig attribute after `.` and a filter after `|` but offers neither as a trigger character.
// Both are safe in prose: PHPantom answers null in HTML text and in `{# #}` comments, so no list opens there.
const TWIG_COMPLETION_TRIGGERS: readonly string[] = ['.', '|'];

/** The characters that open completion as they are typed: the server's, and in Twig the dot and the bar as well. */
function completionTriggers(
  language: string,
  offered: readonly string[] | undefined
): string[] | undefined {
  if (language !== 'twig') return offered === undefined ? undefined : [...offered];
  const own = offered ?? [];
  return [...own, ...TWIG_COMPLETION_TRIGGERS.filter((character) => !own.includes(character))];
}

export {
  completionKindName,
  completionDetails,
  completionRange,
  toCompletionLabel,
  completionTriggers,
  parseCompletion,
  parseCompletionDetails,
};
export type { LspCompletionItem };
