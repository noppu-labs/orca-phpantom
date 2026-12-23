// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// PHPantom's signature help answer, and its shape in Monaco.
// The guards check only what the code branches on; the fields are taken as LSP types them.

import { isRecord } from '../../../../../src/utils/json.ts';
import { markdownValue, type Markup } from '../lsp/markdown.ts';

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

interface MonacoSignature {
  label: string;
  documentation?: { value: string };
  parameters: { label: string | [number, number]; documentation?: { value: string } }[];
  activeParameter?: number;
}

/** Signature help in Monaco's shape. */
const toSignatureHelp = (
  help: LspSignatureHelp
): { activeParameter: number; activeSignature: number; signatures: MonacoSignature[] } => ({
  activeParameter: help.activeParameter ?? 0,
  activeSignature: help.activeSignature ?? 0,
  signatures: help.signatures.map((signature) => ({
    documentation: markdownValue(signature.documentation),
    label: signature.label,
    // A label is either the text or [start, end] offsets into the signature's label, in both.
    parameters: (signature.parameters ?? []).map((parameter) => ({
      documentation: markdownValue(parameter.documentation),
      label: parameter.label,
    })),
    ...(typeof signature.activeParameter === 'number'
      ? { activeParameter: signature.activeParameter }
      : {}),
  })),
});

export { isSignatureHelp, toSignatureHelp };
