// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// PHPantom's hover answer.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import { optional } from '../lsp/checks.ts';
import { isLspText, type LspText } from '../lsp/markdown.ts';
import { isRange } from '../lsp/positions.ts';

interface LspHover {
  contents: LspText;
  range?: LspRange | null;
}

const isHover = (value: unknown): value is LspHover =>
  isRecord(value) && isLspText(value.contents) && optional(value.range, isRange);

/** A hover as sent, or null when the answer is none or any part of it is malformed. */
const parseHover = (value: unknown): LspHover | null => (isHover(value) ? value : null);

export { parseHover };
