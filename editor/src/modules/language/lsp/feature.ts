// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// What every language feature is given: the editor's model, the bridge, what the server offers, and requests that end when Monaco cancels them.

import type { EditorContext } from '../../../platform/monaco/editor-context.ts';
import type { monaco } from '../../../platform/monaco/monaco.ts';
import type { AskOptions, LspBridge, RequestKind } from '../../bridge/bridge.ts';
import type { Place } from './positions.ts';
import { withSignal, type Model } from './shared.ts';

/** A request to PHPantom. `kind` has no default here: each feature says who asked. */
type Ask<Answer> = (
  method: string,
  params: object,
  token: monaco.CancellationToken,
  options: AskOptions & { kind: RequestKind }
) => Promise<Answer>;

interface FeatureContext {
  ctx: EditorContext;
  /** What a feature needs beyond a request; requests go through `ask`, which makes it say who asked. */
  bridge: Pick<LspBridge, 'onRefresh' | 'peek'>;
  capabilities: Record<string, unknown>;
  /** Monaco's language id of the model: the providers are registered for it alone. */
  language: string;
  modelUri: string;
  /** Whether a request is about this editor's model: Monaco asks for every model of the language, peek previews included. */
  ours: (candidate: Model) => boolean;
  /** Read on each answer: a re-target to another worktree changes it, and providers are registered again then. */
  documentUri: () => string;
  ask: Ask<unknown>;
  askDetailed: Ask<Awaited<ReturnType<LspBridge['askDetailed']>>>;
}

/**
 * Gives the files `locations` point at a model. Those it could not read are left out, with a note,
 * unless `keepUnread`: going to a definition goes through the opener and needs no preview.
 */
type WithPreviews = (
  locations: Place[],
  token: monaco.CancellationToken,
  keepUnread: boolean
) => Promise<Place[]>;

function featureContext(
  ctx: EditorContext,
  bridge: LspBridge,
  capabilities: Record<string, unknown>
): FeatureContext {
  const { model } = ctx;
  return {
    ask: async (method, params, token, options) =>
      withSignal(token, async (signal) => bridge.ask(method, params, signal, options)),
    askDetailed: async (method, params, token, options) =>
      withSignal(token, async (signal) => bridge.askDetailed(method, params, signal, options)),
    bridge,
    capabilities,
    ctx,
    documentUri: () => (bridge.status?.state === 'ready' ? bridge.status.uri : ''),
    language: model.getLanguageId(),
    modelUri: model.uri.toString(),
    ours: (candidate) => candidate === model,
  };
}

export { featureContext };
export type { FeatureContext, WithPreviews };
