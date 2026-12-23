// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Monaco's editing features answered by PHPantom through the bridge: going to definitions and references, code lenses, formatting, rename and code actions.
// Only what the server says it supports is registered, for the model's own language, and only this editor's model is answered.

import type { Disposable } from 'orca';

import type { EditorContext } from '../../platform/monaco/editor-context.ts';
import type { LspBridge } from '../bridge/bridge.ts';
import { registerCodeActions } from './code-actions/provider.ts';
import { registerCodeLenses } from './code-lenses/provider.ts';
import { diagnosticsOf } from './diagnostics/provider.ts';
import { registerFormatting } from './formatting/provider.ts';
import { featureContext } from './lsp/feature.ts';
import { disposeAll } from './lsp/shared.ts';
import { peekPreviews } from './navigation/peek.ts';
import { registerNavigation } from './navigation/provider.ts';
import { registerRename } from './rename/provider.ts';

function registerEditingProviders(
  ctx: EditorContext,
  bridge: LspBridge,
  capabilities: Record<string, unknown>
): Disposable {
  const feature = featureContext(ctx, bridge, capabilities);
  const previews = peekPreviews(feature);
  return disposeAll([
    previews,
    // Beside navigation because a lens that lists places shows them in the same peek, with the same previews.
    registerCodeLenses(feature, previews.withPreviews),
    registerNavigation(feature, previews.withPreviews),
    registerFormatting(feature),
    registerRename(feature),
    registerCodeActions(feature, () => diagnosticsOf(ctx.model)),
  ]);
}

export { registerEditingProviders };
