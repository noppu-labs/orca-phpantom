// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Code actions in Monaco (quick fixes and refactorings), answered by PHPantom.

import type { Disposable } from 'orca';

import type { LspRange } from '../../../../../src/protocol.ts';
import { isTruthy } from '../../../../../src/utils/json.ts';
import type { monaco } from '../../../platform/monaco/monaco.ts';
import { showNote } from '../../../platform/page/notes.ts';
import type { FeatureContext } from '../lsp/feature.ts';
import { toLspRange } from '../lsp/positions.ts';
import { canceled, capability, disposeAll, listOrUndefined, noop } from '../lsp/shared.ts';
import { EDIT_NOTE } from '../lsp/workspace-edit.ts';
import {
  diagnosticsTouching,
  parseCodeAction,
  parseCodeActions,
  toCodeAction,
  type LspCodeAction,
  type MonacoWorkspaceEdit,
} from './convert.ts';

const OTHER_FILES_FIX = "This fix also changes other files, which isn't supported yet.";
const MOVED_FIX = 'The file changed after this fix was offered. Ask for it again.';

/** `diagnostics`: what PHPantom last published for the document, as it sent it. */
function registerCodeActions(
  feature: FeatureContext,
  diagnostics: () => { range: LspRange }[]
): Disposable {
  const { ask, capabilities, ctx, documentUri, language, modelUri, ours } = feature;
  if (!isTruthy(capabilities.codeActionProvider)) return disposeAll([]);
  const { monaco, model } = ctx;
  // The server's own action for each one shown, and the model version it was computed against: resolving needs exactly what the server sent, and an edit applies only to that version's text.
  const serverActions = new WeakMap<object, { raw: LspCodeAction; versionId: number }>();
  const kinds = listOrUndefined(capability(capabilities, 'codeActionProvider', 'codeActionKinds'));
  const resolves = Boolean(capability(capabilities, 'codeActionProvider', 'resolveProvider'));
  const toMonacoWorkspaceEdit = (edit: MonacoWorkspaceEdit): monaco.languages.WorkspaceEdit => ({
    edits: edit.edits.map((item) => ({
      ...item,
      resource: item.resource === modelUri ? model.uri : monaco.Uri.parse(item.resource),
    })),
  });
  return monaco.languages.registerCodeActionProvider(
    language,
    {
      async provideCodeActions(textModel, range, context, token) {
        if (!ours(textModel)) return { actions: [], dispose: noop };
        const lspRange = toLspRange(range);
        // Why: the lightbulb outlives typing, so an action must not carry an edit for older text.
        const versionId = model.getVersionId();
        const result = await ask(
          'textDocument/codeAction',
          {
            context: {
              // As PHPantom sent them: a fix finds its diagnostic by what Monaco's markers drop.
              diagnostics: diagnosticsTouching(diagnostics(), lspRange),
              ...(context.only === undefined || context.only === ''
                ? {}
                : { only: [context.only] }),
              // Both number these the same way: 1 invoked, 2 automatic.
              triggerKind: context.trigger,
            },
            range: lspRange,
          },
          token,
          // The lightbulb asks on every cursor move; only an invoked one (1) is someone asking. Silent: hovering a diagnostic asks as invoked too.
          context.trigger === monaco.languages.CodeActionTriggerType.Invoke
            ? { kind: 'user', silent: true }
            : { kind: 'background' }
        );
        const actions: monaco.languages.CodeAction[] = [];
        if (model.getVersionId() !== versionId) return { actions, dispose: noop };
        for (const raw of parseCodeActions(result) ?? []) {
          const converted = toCodeAction(raw, documentUri(), modelUri, versionId);
          if (!converted) continue;
          if (converted.needsResolve && !resolves) continue;
          const action: monaco.languages.CodeAction = {
            title: converted.title,
            ...(converted.kind === undefined || converted.kind === ''
              ? {}
              : { kind: converted.kind }),
            ...(isTruthy(converted.isPreferred) ? { isPreferred: true } : {}),
            ...(converted.disabled === undefined || converted.disabled === ''
              ? {}
              : { disabled: converted.disabled }),
            // Why not when it reaches other files: Monaco resolves an action that has no edit, and resolving is where that case says why nothing happens.
            ...(converted.edit && converted.otherFiles === 0
              ? { edit: toMonacoWorkspaceEdit(converted.edit) }
              : {}),
          };
          serverActions.set(action, { raw, versionId });
          actions.push(action);
        }
        return { actions, dispose: noop };
      },
      // Monaco calls this unbound, and only for an action that has no edit yet.
      async resolveCodeAction(action, token) {
        const offered = serverActions.get(action);
        if (!offered) return action;
        const { raw, versionId } = offered;
        // The action's own ranges are against the text it was offered for; resolving it now would place its edit wrongly.
        if (model.getVersionId() !== versionId) {
          showNote('info', MOVED_FIX, EDIT_NOTE);
          return action;
        }
        const resolved = raw.edit
          ? raw
          : await ask('codeAction/resolve', raw, token, { kind: 'user' });
        if (!isTruthy(resolved)) {
          if (token.isCancellationRequested) throw canceled();
          return action;
        }
        // An action that cannot be read changes nothing: part of its edit would damage the file.
        const readable = parseCodeAction(resolved);
        const converted = readable && toCodeAction(readable, documentUri(), modelUri, versionId);
        if (!converted?.edit) return action;
        if (converted.otherFiles > 0) {
          showNote('info', OTHER_FILES_FIX, EDIT_NOTE);
          return action;
        }
        return { ...action, edit: toMonacoWorkspaceEdit(converted.edit) };
      },
    },
    kinds ? { providedCodeActionKinds: kinds } : undefined
  );
}

export { registerCodeActions };
