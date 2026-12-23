// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// PHPantom's signature help answer, and its shape in Monaco.

import { isRecord } from '../../../../../src/utils/json.ts';
import { isListOf, isNumber, isString, optional } from '../lsp/checks.ts';
import { isLspText, markdownValue, type LspText } from '../lsp/markdown.ts';

interface LspSignatureHelp {
  signatures: {
    label: string;
    documentation?: LspText | null;
    parameters?: { label: string | [number, number]; documentation?: LspText | null }[] | null;
    activeParameter?: number | null;
  }[];
  activeSignature?: number | null;
  activeParameter?: number | null;
}

const LABEL_OFFSETS = 2;

const isLabelOffsets = (value: unknown): boolean =>
  Array.isArray(value) && value.length === LABEL_OFFSETS && isListOf(value, isNumber);

const isParameter = (value: unknown): boolean =>
  isRecord(value) &&
  (isString(value.label) || isLabelOffsets(value.label)) &&
  optional(value.documentation, isLspText);

const isSignature = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.label) &&
  optional(value.documentation, isLspText) &&
  optional(value.parameters, (parameters) => isListOf(parameters, isParameter)) &&
  optional(value.activeParameter, isNumber);

const isSignatureHelp = (value: unknown): value is LspSignatureHelp =>
  isRecord(value) &&
  isListOf(value.signatures, isSignature) &&
  optional(value.activeSignature, isNumber) &&
  optional(value.activeParameter, isNumber);

/**
 * Signature help as sent, or null when it has no signature or any part of it is malformed.
 * Why not only the malformed signature: leaving one out would shift the one `activeSignature` points at.
 */
const parseSignatureHelp = (value: unknown): LspSignatureHelp | null =>
  isSignatureHelp(value) && value.signatures.length > 0 ? value : null;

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

export { parseSignatureHelp, toSignatureHelp };
