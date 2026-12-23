// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// What the editor leaves unasked in Blade and Twig.

import type { Language } from '../../../../../src/protocol.ts';

type Feature =
  | 'semanticTokens'
  | 'inlayHints'
  | 'codeLens'
  | 'documentSymbols'
  | 'signatureHelp'
  | 'formatting'
  | 'rename';

/**
 * What the editor never asks PHPantom for in a language, though the server offers it. Blade: see
 * inlayHintsWanted and codeLensWanted. Twig: PHPantom 1.1.0 answers null to all seven there, so asking
 * would only spend the tab's share of Orca's frame calls, and the semantic tokens provider takes null for busy.
 */
// Why built as Map<Language> and read as Map<string>: a misspelt language key fails to typecheck, and callers pass Monaco's language id, a string.
const NOT_ASKED: ReadonlyMap<string, ReadonlySet<Feature>> = new Map<
  Language,
  ReadonlySet<Feature>
>([
  ['blade', new Set<Feature>(['inlayHints', 'codeLens'])],
  [
    'twig',
    new Set<Feature>([
      'semanticTokens',
      'inlayHints',
      'codeLens',
      'documentSymbols',
      'signatureHelp',
      'formatting',
      'rename',
    ]),
  ],
]);

/** Whether to ask PHPantom for a feature in a language, when the server offers it. */
const asksFor = (language: string, feature: Feature): boolean =>
  NOT_ASKED.get(language)?.has(feature) !== true;

export { asksFor };
