// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Going to definitions, declarations, types, implementations and references in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../../src/utils/json.ts';
import type { monaco } from '../../../platform/monaco/monaco.ts';
import { clearNote, showNote } from '../../../platform/page/notes.ts';
import type { FeatureContext, WithPreviews } from '../lsp/feature.ts';
import { cutNoteFor, mapLocations, NAVIGATION_NOTE, normalizeLocations } from '../lsp/places.ts';
import { atCursor } from '../lsp/positions.ts';
import { disposeAll, type Model } from '../lsp/shared.ts';

function registerNavigation(feature: FeatureContext, withPreviews: WithPreviews): Disposable {
  const { askDetailed, capabilities, ctx, documentUri, language, modelUri, ours } = feature;
  const { monaco, model } = ctx;
  const registered: Disposable[] = [];

  const locate = async (
    method: string,
    textModel: Model,
    position: monaco.Position,
    token: monaco.CancellationToken,
    keepUnread: boolean,
    extra: Record<string, unknown> = {}
  ): Promise<monaco.languages.Location[] | null> => {
    if (!ours(textModel)) return null;
    const answer = await askDetailed(method, { ...atCursor(position), ...extra }, token, {
      kind: 'user',
    });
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

  return disposeAll(registered);
}

export { registerNavigation };
