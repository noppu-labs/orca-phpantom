// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Inlay hints in Monaco's shape, and which languages have them.

import type { LspPosition } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { isAbsent, isListOf, isString, optional } from '../lsp/checks.ts';
import { isMarkupContent, type Markup } from '../lsp/markdown.ts';
import { asksFor } from '../lsp/not-asked.ts';
import { isPosition } from '../lsp/positions.ts';

interface LspInlayHint {
  position: LspPosition;
  label: string | { value: string; tooltip?: string | Markup | null }[];
  kind?: 1 | 2 | null;
  tooltip?: string | Markup | null;
  // Flags are read by their truthiness, so they are never checked.
  paddingLeft?: unknown;
  paddingRight?: unknown;
}

const isTooltip = (value: unknown): boolean => isString(value) || isMarkupContent(value);

const isLabelPart = (value: unknown): boolean =>
  isRecord(value) && isString(value.value) && optional(value.tooltip, isTooltip);

const isInlayHint = (value: unknown): value is LspInlayHint =>
  isRecord(value) &&
  isPosition(value.position) &&
  (isString(value.label) || isListOf(value.label, isLabelPart)) &&
  optional(value.kind, (kind) => kind === 1 || kind === 2) &&
  optional(value.tooltip, isTooltip);

/** The hints of an answer, without the malformed ones; null when the answer is no list. */
const parseInlayHints = (value: unknown): LspInlayHint[] | null =>
  Array.isArray(value) ? value.filter((hint) => isInlayHint(hint)) : null;

const tooltipText = (tooltip: string | Markup): string =>
  typeof tooltip === 'string' ? tooltip : tooltip.value;

/** An inlay hint in Monaco's shape. Both number their kinds the same way: 1 type, 2 parameter. */
function toInlayHint(hint: LspInlayHint): {
  label: string | { label: string; tooltip?: string }[];
  position: { lineNumber: number; column: number };
  kind?: 1 | 2;
  tooltip?: string | { value: string };
  paddingLeft?: boolean;
  paddingRight?: boolean;
} {
  const label =
    typeof hint.label === 'string'
      ? hint.label
      : hint.label.map((part) => ({
          label: part.value,
          ...(isAbsent(part.tooltip) ? {} : { tooltip: tooltipText(part.tooltip) }),
        }));
  return {
    label,
    position: { column: hint.position.character + 1, lineNumber: hint.position.line + 1 },
    ...(isAbsent(hint.kind) ? {} : { kind: hint.kind }),
    ...(isAbsent(hint.tooltip)
      ? {}
      : {
          tooltip: typeof hint.tooltip === 'string' ? hint.tooltip : { value: hint.tooltip.value },
        }),
    ...(isTruthy(hint.paddingLeft) ? { paddingLeft: true } : {}),
    ...(isTruthy(hint.paddingRight) ? { paddingRight: true } : {}),
  };
}

/**
 * Whether to ask for inlay hints: when the server offers them, and not in Blade, where PHPantom 1.1.0
 * hints its compiled view (`value:` after each `{{`, `args:` inside directives) rather than the code.
 */
const inlayHintsWanted = (language: string, capabilities: Record<string, unknown>): boolean =>
  Boolean(capabilities.inlayHintProvider) && asksFor(language, 'inlayHints');

export { parseInlayHints, toInlayHint, inlayHintsWanted };
