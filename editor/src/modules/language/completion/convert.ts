// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Completion answers in Monaco's shape.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { markdownValue, type toMarkdown } from '../lsp/markdown.ts';
import type { MonacoRange } from '../lsp/positions.ts';
import { toMonacoEdit, type LspTextEdit } from '../lsp/text-edits.ts';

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
const completionKindName = (kind: number | undefined): CompletionKindName =>
  completionKindNames[kind ?? 1] ?? 'Text';

interface LspCompletionDetails {
  detail?: string;
  documentation?: Parameters<typeof toMarkdown>[0];
  additionalTextEdits?: LspTextEdit[];
}

/** A completion's edit: a plain text edit, or LSP's insert and replace ranges. */
type LspCompletionEdit =
  | LspTextEdit
  | { newText: string; range?: undefined; insert: LspRange; replace: LspRange };

interface LspCompletionItem extends LspCompletionDetails {
  label: string;
  labelDetails?: { detail?: string; description?: string };
  kind?: number;
  textEdit?: LspCompletionEdit;
  insertText?: string;
  insertTextFormat?: number;
  filterText?: string;
  sortText?: string;
  preselect?: boolean;
  commitCharacters?: string[];
  deprecated?: boolean;
  tags?: number[];
}

const isCompletionDetails = (value: unknown): value is LspCompletionDetails => isRecord(value);

const isCompletionItemList = (value: unknown): value is LspCompletionItem[] => Array.isArray(value);

/** A completion answer's items, from a bare list or a CompletionList; none when there is neither. */
function completionItems(result: unknown): LspCompletionItem[] {
  let items: unknown = [];
  if (Array.isArray(result)) items = result;
  else if (isRecord(result)) items = result.items ?? [];
  // Why throw: anything else has no items to read, and mapping over it throws too.
  if (!isCompletionItemList(items)) throw new TypeError('completion items are not a list');
  return items;
}

/**
 * What a server fills in when asked to resolve a completion item: the documentation, a detail line and,
 * above all, the edits that go with picking it (the import that makes a symbol from another file usable).
 * Only what the server gave is returned, so nothing already known is overwritten with nothing.
 */
function completionDetails(resolved: unknown): {
  detail?: string;
  documentation?: { value: string };
  additionalTextEdits?: { range: MonacoRange; text: string }[];
} {
  if (!isCompletionDetails(resolved)) {
    return {};
  }
  const documentation = markdownValue(resolved.documentation);
  return {
    ...(isTruthy(resolved.detail) ? { detail: resolved.detail } : {}),
    ...(documentation ? { documentation } : {}),
    ...(isTruthy(resolved.additionalTextEdits?.length)
      ? { additionalTextEdits: resolved.additionalTextEdits?.map(toMonacoEdit) }
      : {}),
  };
}

/** A completion label, with PHPantom's signature (`detail`) and class (`description`) when it sent them. */
function toCompletionLabel(item: {
  label: string;
  labelDetails?: { detail?: string; description?: string };
}): string | { label: string; detail?: string; description?: string } {
  const { detail, description } = item.labelDetails ?? {};
  const hasDetail = isTruthy(detail);
  const hasDescription = isTruthy(description);
  if (!hasDetail && !hasDescription) {
    return item.label;
  }
  return {
    label: item.label,
    ...(hasDetail ? { detail } : {}),
    ...(hasDescription ? { description } : {}),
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
  completionItems,
  completionDetails,
  toCompletionLabel,
  completionTriggers,
};
export type { LspCompletionItem };
