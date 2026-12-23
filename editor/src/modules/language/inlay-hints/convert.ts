// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Inlay hints in Monaco's shape, and which languages have them.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import type { LspPosition } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { asksFor } from '../lsp/not-asked.ts';

interface LspInlayHint {
  position: LspPosition;
  label: string | { value: string; tooltip?: string }[];
  kind?: 1 | 2;
  tooltip?: string | { kind: string; value: string };
  paddingLeft?: boolean;
  paddingRight?: boolean;
}

const isInlayHintList = (value: unknown): value is LspInlayHint[] => Array.isArray(value);

// Why: a label part's tooltip may be MarkupContent on the wire even where the type says string.
const tooltipText = (tooltip: unknown): string => {
  if (typeof tooltip === 'string') return tooltip;
  // oxlint-disable-next-line typescript/no-base-to-string -- a MarkupContent value is a string; anything else a server sends is shown as String() shows it
  return String(isRecord(tooltip) ? (tooltip.value ?? '') : '');
};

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
          ...(part.tooltip === undefined ? {} : { tooltip: tooltipText(part.tooltip) }),
        }));
  return {
    label,
    position: { column: hint.position.character + 1, lineNumber: hint.position.line + 1 },
    ...(hint.kind === undefined ? {} : { kind: hint.kind }),
    ...(hint.tooltip === undefined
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

export { isInlayHintList, toInlayHint, inlayHintsWanted };
