// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Hover and documentation text of any LSP shape as Markdown.

import { isRecord } from '../../../../../src/utils/json.ts';
import { isListOf, isString, optional } from './checks.ts';

type MarkedString = string | { language: string; value: string };

interface Markup {
  kind?: string | null;
  value: string;
}

/** Every shape LSP gives hover and documentation text. */
type LspText = MarkedString | MarkedString[] | Markup;

const isMarkedString = (value: unknown): value is MarkedString =>
  isString(value) || (isRecord(value) && isString(value.language) && isString(value.value));

const isMarkupContent = (value: unknown): value is Markup =>
  isRecord(value) &&
  !('language' in value) &&
  isString(value.value) &&
  optional(value.kind, isString);

const isMarkup = (value: unknown): value is LspText =>
  isMarkedString(value) || isMarkupContent(value) || isListOf(value, isMarkedString);

/** Hover and documentation text of any LSP shape as Markdown. */
function toMarkdown(contents: LspText | undefined | null): string[] {
  if (contents === undefined || contents === null) {
    return [];
  }
  const items = Array.isArray(contents) ? contents : [contents];
  return items
    .map((item) => {
      if (typeof item === 'string') {
        return item;
      }
      if ('language' in item) {
        return `\`\`\`${item.language}\n${item.value}\n\`\`\``;
      }
      return item.kind === 'plaintext' ? escapeMarkdown(item.value) : item.value;
    })
    .filter((text) => text.trim() !== '');
}

function escapeMarkdown(text: string): string {
  return text.replaceAll(/[\\`*_{}[\]()#+\-.!|>]/gu, String.raw`\$&`);
}

/** Hover or documentation text of any LSP shape as one Markdown value, or undefined when there is none. */
function markdownValue(contents: LspText | undefined | null): { value: string } | undefined {
  const text = toMarkdown(contents).join('\n\n');
  return text ? { value: text } : undefined;
}

export { isMarkup, isMarkupContent, toMarkdown, markdownValue };
export type { LspText, MarkedString, Markup };
