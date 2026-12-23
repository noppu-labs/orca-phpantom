// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// PHPantom's signature help answer.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import { isRecord } from '../../../../../src/utils/json.ts';
import type { Markup } from '../lsp/markdown.ts';

interface LspSignatureHelp {
  signatures: {
    label: string;
    documentation?: string | Markup;
    parameters?: { label: string | [number, number]; documentation?: string | Markup }[];
    activeParameter?: number;
  }[];
  activeSignature?: number;
  activeParameter?: number;
}

const isSignatureHelp = (value: unknown): value is LspSignatureHelp => isRecord(value);

export { isSignatureHelp };
