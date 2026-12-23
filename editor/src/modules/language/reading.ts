// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Monaco's reading features answered by PHPantom through the bridge: completion, hover, signature help, semantic colouring, inlay hints and the outline.
// Only what the server says it supports is registered, for the model's own language, and only this editor's model is answered.

import type { Disposable } from 'orca';

import type { EditorContext } from '../../platform/monaco/editor-context.ts';
import type { LspBridge } from '../bridge/bridge.ts';
import { registerCompletion } from './completion/provider.ts';
import { registerHover } from './hover/provider.ts';
import { registerInlayHints } from './inlay-hints/provider.ts';
import { featureContext } from './lsp/feature.ts';
import { disposeAll } from './lsp/shared.ts';
import type { NoteOutlineCut } from './lsp/symbols.ts';
import { registerOutline } from './outline/provider.ts';
import { registerSemanticTokens } from './semantic-tokens/provider.ts';
import { registerSignatureHelp } from './signature-help/provider.ts';

function registerReadingProviders(
  ctx: EditorContext,
  bridge: LspBridge,
  capabilities: Record<string, unknown>,
  noteOutlineCut: NoteOutlineCut
): Disposable {
  const feature = featureContext(ctx, bridge, capabilities);
  return disposeAll([
    registerCompletion(feature),
    registerHover(feature),
    registerSignatureHelp(feature),
    registerSemanticTokens(feature),
    registerInlayHints(feature),
    registerOutline(feature, noteOutlineCut),
  ]);
}

export { registerReadingProviders };
