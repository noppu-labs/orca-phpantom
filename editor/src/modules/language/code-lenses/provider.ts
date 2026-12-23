// Monaco's code lenses answered by PHPantom through the bridge: the lines above a class or a method that count its references, name the routes that reach it, and link it to its tests, factory, policy and migrations.
// A lens that lists places becomes a link: one place is gone to, several open in the peek. Any other lens is shown as text.

import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import type { EditorContext } from '../../../platform/monaco/editor-context.ts';
import type { CommandRunner, monaco } from '../../../platform/monaco/monaco.ts';
import { clearNote, showNote } from '../../../platform/page/notes.ts';
import type { LspBridge } from '../../bridge/bridge.ts';
import { cutNoteFor, mapLocations, NAVIGATION_NOTE } from '../lsp/places.ts';
import { fromLspRange, type LspPosition, type MonacoRange } from '../lsp/positions.ts';
import { capability, disposeAll, noop, withSignal, type Disposable } from '../lsp/shared.ts';
import {
  codeLensList,
  codeLensWanted,
  isCodeLens,
  lensTargets,
  type LspCodeLens,
  type LspCommand,
} from './convert.ts';

/** The command a lens link runs here, with where the list opens from, the places, and how many places the worker cut. */
const OPEN_LENS = 'phpantom.openLens';
// Monaco's own command for a list of places: it goes to a single one and shows several in the peek.
const GO_TO_LOCATIONS = 'editor.action.goToLocations';
const LENS_NOTE = `${NAVIGATION_NOTE}-lens`;

interface Place {
  uri: string;
  range: MonacoRange;
}
interface Anchor {
  lineNumber: number;
  column: number;
}
/** Gives the files of `locations` a model for the peek, and leaves out those it could not read. */
type WithPreviews = (
  locations: Place[],
  token: monaco.CancellationToken,
  keepUnread: boolean
) => Promise<Place[]>;

// What a click hands back is what this file put in the lens; the checks keep any other caller of the command out.
const isAnchor = (value: unknown): value is Anchor =>
  isRecord(value) && typeof value.lineNumber === 'number' && typeof value.column === 'number';
const isPlaceList = (value: unknown): value is Place[] =>
  Array.isArray(value) &&
  value.every((place) => isRecord(place) && typeof place.uri === 'string' && isRecord(place.range));

/** Settles once Monaco gives up on a request, which it does as soon as it asks again. */
const untilCanceled = async (token: monaco.CancellationToken): Promise<null> =>
  new Promise((resolve) => {
    if (token.isCancellationRequested) {
      resolve(null);
      return;
    }
    const listener = token.onCancellationRequested(() => {
      listener.dispose();
      resolve(null);
    });
  });

function registerCodeLenses(
  ctx: EditorContext,
  bridge: LspBridge,
  capabilities: Record<string, unknown>,
  withPreviews: WithPreviews
): Disposable {
  const { monaco, model, editor } = ctx;
  const language = model.getLanguageId();
  if (!codeLensWanted(language, capabilities)) return disposeAll([]);
  const modelUri = model.uri.toString();
  // Read on each answer, as the other providers do: a re-target to another worktree changes it.
  const documentUri = (): string => (bridge.status?.state === 'ready' ? bridge.status.uri : '');
  // The server's own lens for each one shown: resolving it needs exactly what the server sent.
  const serverLenses = new WeakMap<object, LspCodeLens>();
  let shown: { version: number; lenses: monaco.languages.CodeLens[] } | undefined;

  const toCommand = (
    command: LspCommand,
    start: LspPosition,
    cut: number
  ): monaco.languages.Command => {
    const targets = lensTargets(command, documentUri());
    // An empty id is how Monaco shows a lens as text instead of a link.
    if (!targets) return { id: '', title: command.title };
    return {
      arguments: [
        targets.anchor ?? { column: start.character + 1, lineNumber: start.line + 1 },
        mapLocations(targets.locations, documentUri(), modelUri),
        cut,
      ],
      id: OPEN_LENS,
      title: command.title,
    };
  };

  const open = async (
    run: CommandRunner,
    anchor: Anchor,
    places: Place[],
    cut: number
  ): Promise<void> => {
    // Only the peek shows the files' text; a single place is opened in a tab of its own, which needs no preview.
    // A click has nothing that cancels it, so the token is one nobody cancels.
    const listed =
      places.length > 1
        ? await withPreviews(places, new monaco.CancellationTokenSource().token, false)
        : places;
    if (listed.length === 0) return;
    // Why: Monaco opens the list from the focused editor, and a click on a lens can leave none focused.
    editor.focus();
    await run(
      GO_TO_LOCATIONS,
      model.uri,
      anchor,
      listed.map((place) => ({
        range: place.range,
        uri: place.uri === modelUri ? model.uri : monaco.Uri.parse(place.uri),
      })),
      'peek'
    );
    const note = cutNoteFor(listed.length, cut);
    if (note === null) clearNote(LENS_NOTE);
    else showNote('info', note, LENS_NOTE);
  };

  const changed = new monaco.Emitter<monaco.languages.CodeLensProvider>();
  const provider: monaco.languages.CodeLensProvider = {
    onDidChange: changed.event,
    async provideCodeLenses(textModel, token) {
      if (textModel !== model) return null;
      const result = codeLensList(
        await withSignal(token, async (signal) =>
          bridge.ask('textDocument/codeLens', {}, signal, { kind: 'background' })
        )
      );
      if (!result) {
        // No answer is not "no lenses": Orca held the call back, or the text changed while it waited. An empty list would take every lens away and move each line of the file up until the next answer.
        // The lenses shown still fit when the text is the one they were made for.
        if (shown?.version === model.getVersionId()) return { dispose: noop, lenses: shown.lenses };
        // Otherwise leave the request open, so Monaco keeps what it shows (it moves lenses with the text itself) until it asks again: after the next edit, or the refresh the bridge sends once a held call can go.
        return untilCanceled(token);
      }
      const lenses = result.map((raw) => {
        const lens: monaco.languages.CodeLens = {
          range: fromLspRange(raw.range),
          ...(raw.command ? { command: toCommand(raw.command, raw.range.start, 0) } : {}),
        };
        serverLenses.set(lens, raw);
        return lens;
      });
      shown = { lenses, version: model.getVersionId() };
      return { dispose: noop, lenses };
    },
    // PHPantom leaves a class's reference count to this: counting it searches the whole project.
    ...(isTruthy(capability(capabilities, 'codeLensProvider', 'resolveProvider'))
      ? {
          async resolveCodeLens(textModel, lens, token) {
            const raw = serverLenses.get(lens);
            if (textModel !== model || !raw || lens.command) return lens;
            const answer = await withSignal(token, async (signal) =>
              bridge.askDetailed('codeLens/resolve', raw, signal, { kind: 'background' })
            );
            const resolved = answer?.result;
            if (!isCodeLens(resolved) || !resolved.command) return lens;
            // Why on the lens itself: Monaco resolves a lens that has no command again each time it comes into view.
            // oxlint-disable-next-line eslint/no-param-reassign -- the lens Monaco holds is the one that must carry the command, or every scroll asks the server again
            lens.command = toCommand(resolved.command, raw.range.start, answer?.truncated ?? 0);
            return lens;
          },
        }
      : {}),
  };

  return disposeAll([
    changed,
    bridge.onRefresh((kinds) => {
      if (kinds.includes('codeLens')) changed.fire(provider);
    }),
    monaco.editor.registerCommand(
      OPEN_LENS,
      (accessor: unknown, anchor: unknown, places: unknown, cut: unknown) => {
        if (!isAnchor(anchor) || !isPlaceList(places) || places.length === 0) return;
        // Why now: Monaco's accessor works only until this handler returns, and the files are read after that.
        const run = ctx.commandRunner(accessor);
        open(run, anchor, places, typeof cut === 'number' ? cut : 0).catch((error: unknown) => {
          // oxlint-disable-next-line eslint/no-console -- last resort for a lens that failed to open: Orca copies a frame's console errors into orca plugin logs
          console.error('PHPantom could not open a code lens', error);
        });
      }
    ),
    monaco.languages.registerCodeLensProvider(language, provider),
  ]);
}

export { OPEN_LENS, registerCodeLenses };
export type { WithPreviews };
