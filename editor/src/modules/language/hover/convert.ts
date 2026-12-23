// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// PHPantom's hover answer.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';
import type { MarkedString, Markup } from '../lsp/markdown.ts';

interface LspHover {
  contents: MarkedString | MarkedString[] | Markup;
  range?: LspRange;
}

const isHover = (value: unknown): value is LspHover => isRecord(value);

export { isHover };
