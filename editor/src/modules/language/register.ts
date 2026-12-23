// Registers every language feature that answers Monaco's requests, and builds what several of them share. Diagnostics are pushed instead: attach.ts shows them, before it attaches.
// The one file here that knows more than one feature; each feature registers only what the server says it supports.

import type { Disposable } from 'orca';

import type { EditorContext } from '../../platform/monaco/editor-context.ts';
import type { LspBridge } from '../bridge/bridge.ts';
import { registerCodeActions } from './code-actions/provider.ts';
import { registerCodeLenses } from './code-lenses/provider.ts';
import { registerCompletion } from './completion/provider.ts';
import { diagnosticsOf } from './diagnostics/provider.ts';
import { registerFormatting } from './formatting/provider.ts';
import { registerHover } from './hover/provider.ts';
import { registerInlayHints } from './inlay-hints/provider.ts';
import { featureContext, type WithPreviews } from './lsp/feature.ts';
import { disposeAll } from './lsp/shared.ts';
import type { NoteOutlineCut } from './lsp/symbols.ts';
import { installOpener } from './navigation/opener.ts';
import { peekPreviews } from './navigation/peek.ts';
import { registerNavigation } from './navigation/provider.ts';
import { registerOutline } from './outline/provider.ts';
import { registerRename } from './rename/provider.ts';
import { registerSemanticTokens } from './semantic-tokens/provider.ts';
import { registerSignatureHelp } from './signature-help/provider.ts';

/** Stands in when the previews failed to register: going to a place needs none, but a list then shows no text of other files. */
// oxlint-disable-next-line typescript/require-await -- the type asks for a promise, and there is nothing to wait for
const withoutPreviews: WithPreviews = async (places) => places;

/** `capabilities` are those of the server just attached: call this again for each new one, and dispose the last. */
function registerLanguageFeatures(
  ctx: EditorContext,
  bridge: LspBridge,
  capabilities: Record<string, unknown>,
  noteOutlineCut: NoteOutlineCut
): Disposable {
  const feature = featureContext(ctx, bridge, capabilities);
  const registered: Disposable[] = [];
  // Each on its own: a failure in one leaves the others working.
  const register = (what: string, run: () => Disposable): void => {
    try {
      registered.push(run());
    } catch (error) {
      // oxlint-disable-next-line eslint/no-console -- last resort for a provider that failed to register: Orca copies a frame's console errors into orca plugin logs
      console.error(`PHPantom ${what} failed to register`, error);
    }
  };
  register('completion', () => registerCompletion(feature));
  register('hover', () => registerHover(feature));
  register('signature help', () => registerSignatureHelp(feature));
  register('semantic tokens', () => registerSemanticTokens(feature));
  register('inlay hints', () => registerInlayHints(feature));
  register('outline', () => registerOutline(feature, noteOutlineCut));
  // Shared: a lens that lists places shows them in the same peek as navigation.
  let withPreviews = withoutPreviews;
  register('peek previews', () => {
    const previews = peekPreviews(feature);
    ({ withPreviews } = previews);
    return previews;
  });
  register('code lenses', () => registerCodeLenses(feature, withPreviews));
  register('navigation', () => registerNavigation(feature, withPreviews));
  register('formatting', () => registerFormatting(feature));
  register('rename', () => registerRename(feature));
  register('code actions', () => registerCodeActions(feature, () => diagnosticsOf(ctx.model)));
  register('editor opener', () => installOpener(ctx, bridge));
  return disposeAll(registered);
}

export { registerLanguageFeatures };
