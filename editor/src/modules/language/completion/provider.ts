// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Completion in Monaco, answered by PHPantom.

import type { Disposable } from 'orca';

import { isTruthy } from '../../../../../src/utils/json.ts';
import type { EditorContext } from '../../../platform/monaco/editor-context.ts';
import type { monaco } from '../../../platform/monaco/monaco.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { markdownValue } from '../lsp/markdown.ts';
import { atCursor, fromLspRange } from '../lsp/positions.ts';
import { canceled, capability, disposeAll, listOrUndefined } from '../lsp/shared.ts';
import { toMonacoEdit } from '../lsp/text-edits.ts';
import {
  completionDetails,
  completionKindName,
  completionTriggers,
  parseCompletion,
  parseCompletionDetails,
  toCompletionLabel,
  type LspCompletionItem,
} from './convert.ts';

/** A completion item as Monaco takes it; `fallback` is what it replaces when the server names no range. Here rather than in convert.ts, because it needs Monaco's own enums. */
function toSuggestion(
  { languages }: EditorContext['monaco'],
  item: LspCompletionItem,
  fallback: monaco.IRange
): monaco.languages.CompletionItem {
  const edit = item.textEdit;
  let range: monaco.languages.CompletionItem['range'] = fallback;
  if (edit) {
    range = edit.range
      ? fromLspRange(edit.range)
      : { insert: fromLspRange(edit.insert), replace: fromLspRange(edit.replace) };
  }
  return {
    additionalTextEdits: item.additionalTextEdits?.map((textEdit) => toMonacoEdit(textEdit)),
    commitCharacters: item.commitCharacters ?? undefined,
    detail: item.detail ?? undefined,
    documentation: markdownValue(item.documentation),
    filterText: item.filterText ?? undefined,
    insertText: edit?.newText ?? item.insertText ?? item.label,
    insertTextRules:
      item.insertTextFormat === 2
        ? languages.CompletionItemInsertTextRule.InsertAsSnippet
        : undefined,
    kind: languages.CompletionItemKind[completionKindName(item.kind)],
    label: toCompletionLabel(item),
    preselect: isTruthy(item.preselect),
    range,
    sortText: item.sortText ?? undefined,
    tags:
      isTruthy(item.deprecated) || item.tags?.includes(1) === true
        ? [languages.CompletionItemTag.Deprecated]
        : undefined,
  };
}

function registerCompletion(feature: FeatureContext): Disposable {
  const { ask, capabilities, ctx, language, ours } = feature;
  if (!isTruthy(capabilities.completionProvider)) return disposeAll([]);
  const { monaco } = ctx;
  // The server's own item for each suggestion shown: resolving it needs exactly what the server sent.
  const serverItems = new WeakMap<object, LspCompletionItem>();
  return monaco.languages.registerCompletionItemProvider(language, {
    async provideCompletionItems(textModel, position, context, token) {
      if (!ours(textModel)) return { suggestions: [] };
      const result = await ask(
        'textDocument/completion',
        {
          ...atCursor(position),
          // Monaco counts trigger kinds from 0, LSP from 1, in the same order.
          context: {
            triggerKind: context.triggerKind + 1,
            ...(context.triggerCharacter === undefined || context.triggerCharacter === ''
              ? {}
              : { triggerCharacter: context.triggerCharacter }),
          },
        },
        token,
        // Why passive even for "invoked" (0): Monaco reports quick suggestions while typing that way too.
        { kind: 'passive' }
      );
      const completion = parseCompletion(result);
      if (!completion) return { suggestions: [] };
      const word = textModel.getWordUntilPosition(position);
      const fallback = new monaco.Range(
        position.lineNumber,
        word.startColumn,
        position.lineNumber,
        word.endColumn
      );
      return {
        incomplete: completion.incomplete,
        suggestions: completion.items.map((item) => {
          const suggestion = toSuggestion(monaco, item, fallback);
          serverItems.set(suggestion, item);
          return suggestion;
        }),
      };
    },
    // Why: PHPantom sends an item's documentation only here. Its `use` import comes with the list, and again here.
    resolveCompletionItem: isTruthy(
      capability(capabilities, 'completionProvider', 'resolveProvider')
    )
      ? async (suggestion, token) => {
          const raw = serverItems.get(suggestion);
          if (!raw) return suggestion;
          // Why user, not passive: Monaco also resolves here when the item is accepted, and applies the edits that come with it.
          // Silent: it resolves every item that gets focus, too.
          const resolved = await ask('completionItem/resolve', raw, token, {
            kind: 'user',
            silent: true,
          });
          // Monaco resolves an item once; one with no answer must say so to be resolved again later.
          if (resolved === null) throw canceled();
          const details = parseCompletionDetails(resolved);
          return details ? { ...suggestion, ...completionDetails(details) } : suggestion;
        }
      : undefined,
    triggerCharacters: completionTriggers(
      language,
      listOrUndefined(capability(capabilities, 'completionProvider', 'triggerCharacters'))
    ),
  });
}

export { registerCompletion };
