// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Monaco's editing features answered by PHPantom through the bridge: going to definitions and references, code lenses, formatting, rename and code actions.
// Only what the server says it supports is registered, for the model's own language, and only this editor's model is answered.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../src/utils/json.ts';
import { languageOfName } from '../../../../src/utils/language.ts';
import { isFileUri } from '../../../../src/utils/uri.ts';
import type { EditorContext } from '../../platform/monaco/editor-context.ts';
import type { monaco } from '../../platform/monaco/monaco.ts';
import { clearNote, showNote } from '../../platform/page/notes.ts';
import type { LspBridge } from '../bridge/bridge.ts';
import { registerCodeActions } from './code-actions/provider.ts';
import { registerCodeLenses } from './code-lenses/provider.ts';
import { diagnosticsOf } from './diagnostics/provider.ts';
import { registerFormatting } from './formatting/provider.ts';
import { featureContext } from './lsp/feature.ts';
import { cutNoteFor, mapLocations, NAVIGATION_NOTE, normalizeLocations } from './lsp/places.ts';
import { atCursor, type Place } from './lsp/positions.ts';
import { disposeAll, noop, withSignal, type Model } from './lsp/shared.ts';
import { afterPeek, moreResultsNote, peekBatch, PeekModels } from './navigation/peek.ts';
import { registerRename } from './rename/provider.ts';

/**
 * A peeked file's language by its name, as PHPantom tells them apart. A file this plugin does not
 * open, such as the YAML a Twig route goes to, is plain text rather than coloured as PHP.
 */
function languageOfUri(uri: string): string {
  const name = uri.slice(uri.lastIndexOf('/') + 1);
  try {
    return languageOfName(decodeURIComponent(name)) ?? 'plaintext';
  } catch {
    return 'plaintext';
  }
}

function registerEditingProviders(
  ctx: EditorContext,
  bridge: LspBridge,
  capabilities: Record<string, unknown>
): Disposable {
  const feature = featureContext(ctx, bridge, capabilities);
  const { monaco, model } = ctx;
  const language = model.getLanguageId();
  const registered: Disposable[] = [];
  const ours = (candidate: Model): boolean => candidate === model;
  const modelUri = model.uri.toString();
  // Read on each answer: a re-target to another worktree changes it, and providers are registered again then.
  const documentUri = (): string => (bridge.status?.state === 'ready' ? bridge.status.uri : '');

  // --- definitions and references ---
  const peekModels = new PeekModels((uri, text) => {
    const resource = monaco.Uri.parse(uri);
    // Why check: Monaco throws on a second model for one URI; one made elsewhere is not ours to dispose.
    if (monaco.editor.getModel(resource)) return { dispose: noop };
    return monaco.editor.createModel(text, languageOfUri(uri), resource);
  });
  registered.push(
    peekModels,
    // Peek models stand for files on disk that nothing here saves: an editor showing one (the peek's preview) is read-only, so nobody types into a copy that goes nowhere.
    monaco.editor.onDidCreateEditor((created) => {
      if (created === ctx.editor) return;
      // Why not at once: the event fires inside the editor's constructor, before it has a model.
      created.onDidChangeModel(() => {
        const shown = created.getModel();
        const peek = Boolean(shown && peekModels.has(shown.uri.toString()));
        // An embedded editor keeps what it is given over its parent's options: never make it writable when the editor it belongs to is read-only.
        created.updateOptions({
          readOnly: peek || ctx.editor.getOption(monaco.editor.EditorOption.readOnly),
        });
      });
    })
  );

  /**
   * Gives the files `locations` point at a model. Those it could not read are left out, with a note,
   * unless `keepUnread`: going to a definition goes through the opener and needs no preview.
   */
  const withPreviews = async (
    locations: Place[],
    token: monaco.CancellationToken,
    keepUnread: boolean
  ): Promise<Place[]> => {
    const files = [...new Set(locations.map((location) => location.uri))].filter((uri) =>
      isFileUri(uri)
    );
    peekModels.touch(files);
    const wanted = files.filter((uri) => !monaco.editor.getModel(monaco.Uri.parse(uri)));
    if (wanted.length === 0) return locations;
    const answer = await withSignal(token, async (signal) =>
      bridge.peek(peekBatch(wanted), signal)
    );
    // No answer at all: keep every result, so going to one still works without its preview.
    if (!answer) return locations;
    peekModels.ensure(answer.files);
    const { shown, left } = afterPeek(
      locations,
      wanted,
      answer.files.map((file) => file.uri),
      keepUnread
    );
    if (left > 0) showNote('info', moreResultsNote(left), NAVIGATION_NOTE);
    return shown;
  };

  const locate = async (
    method: string,
    textModel: Model,
    position: monaco.Position,
    token: monaco.CancellationToken,
    keepUnread: boolean,
    extra: Record<string, unknown> = {}
  ): Promise<monaco.languages.Location[] | null> => {
    if (!ours(textModel)) return null;
    const answer = await withSignal(token, async (signal) =>
      bridge.askDetailed(method, { ...atCursor(position), ...extra }, signal, { kind: 'user' })
    );
    const found = normalizeLocations(answer?.result);
    const locations = await withPreviews(
      mapLocations(found, documentUri(), modelUri),
      token,
      keepUnread
    );
    // Why after the previews: the note counts what is shown, and a query that was not cut clears the last one's.
    if (answer) {
      const cutNote = cutNoteFor(locations.length, answer.truncated);
      if (cutNote !== null && cutNote !== '') showNote('info', cutNote, `${NAVIGATION_NOTE}-cut`);
      else clearNote(`${NAVIGATION_NOTE}-cut`);
    }
    return locations.map((location): monaco.languages.Location => ({
      range: location.range,
      uri: location.uri === modelUri ? model.uri : monaco.Uri.parse(location.uri),
    }));
  };

  // Here because a lens that lists places shows them in the same peek, with the same previews.
  registered.push(registerCodeLenses(ctx, bridge, capabilities, withPreviews));

  if (isTruthy(capabilities.definitionProvider)) {
    registered.push(
      monaco.languages.registerDefinitionProvider(language, {
        provideDefinition: async (textModel, position, token) =>
          locate('textDocument/definition', textModel, position, token, true),
      })
    );
  }
  if (isTruthy(capabilities.declarationProvider)) {
    registered.push(
      monaco.languages.registerDeclarationProvider(language, {
        provideDeclaration: async (textModel, position, token) =>
          locate('textDocument/declaration', textModel, position, token, true),
      })
    );
  }
  if (isTruthy(capabilities.typeDefinitionProvider)) {
    registered.push(
      monaco.languages.registerTypeDefinitionProvider(language, {
        provideTypeDefinition: async (textModel, position, token) =>
          locate('textDocument/typeDefinition', textModel, position, token, true),
      })
    );
  }
  if (isTruthy(capabilities.implementationProvider)) {
    registered.push(
      monaco.languages.registerImplementationProvider(language, {
        provideImplementation: async (textModel, position, token) =>
          locate('textDocument/implementation', textModel, position, token, false),
      })
    );
  }
  if (isTruthy(capabilities.referencesProvider)) {
    registered.push(
      monaco.languages.registerReferenceProvider(language, {
        provideReferences: async (textModel, position, context, token) =>
          locate('textDocument/references', textModel, position, token, false, {
            context: { includeDeclaration: context.includeDeclaration },
          }),
      })
    );
  }

  registered.push(
    registerFormatting(feature),
    registerRename(feature),
    registerCodeActions(feature, () => diagnosticsOf(model))
  );

  return disposeAll(registered);
}

export { languageOfUri, registerEditingProviders };
