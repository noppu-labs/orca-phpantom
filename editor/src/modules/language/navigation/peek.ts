// The read-only models that stand for the files a peek or a Cmd-hover previews: Monaco shows only models it has.
// Monaco comes in through the feature's context, so Node can test this.

import type { Disposable } from 'orca';

import { PEEK_MAX_FILES } from '../../../../../src/constants/peek.ts';
import { languageOfName } from '../../../../../src/utils/language.ts';
import { isFileUri } from '../../../../../src/utils/uri.ts';
import { showNote } from '../../../platform/page/notes.ts';
import type { FeatureContext, WithPreviews } from '../lsp/feature.ts';
import { NAVIGATION_NOTE } from '../lsp/places.ts';
import type { Place } from '../lsp/positions.ts';
import { disposeAll, noop, withSignal } from '../lsp/shared.ts';

// Preview models kept at once; each holds a whole file.
const PEEK_MODEL_LIMIT = 30;

/**
 * After a peek: the locations to show, and how many were left out because their file was asked for and
 * not read. `keepUnread` keeps them all: a definition is gone to through the opener, which needs no preview.
 */
function afterPeek(
  locations: Place[],
  asked: string[],
  read: string[],
  keepUnread: boolean
): { shown: Place[]; left: number } {
  if (keepUnread) return { left: 0, shown: locations };
  const got = new Set(read);
  const missing = new Set(asked.filter((uri) => !got.has(uri)));
  const shown = locations.filter((location) => !missing.has(location.uri));
  return { left: locations.length - shown.length, shown };
}

/** The files one peek asks for. Pass the whole list to `afterPeek`, so locations in the rest are left out with a note. */
const peekBatch = (wanted: string[]): string[] => wanted.slice(0, PEEK_MAX_FILES);

const moreResultsNote = (count: number): string =>
  count === 1
    ? '1 more result is in a file not shown here.'
    : `${count} more results are in files not shown here.`;

interface Preview extends Disposable {
  show: (text: string) => void;
}

/** The models made for previews, at most `limit` of them; the least recently used goes first. */
class PeekModels {
  private readonly create: (uri: string, text: string) => Preview;
  private readonly keyOf: (uri: string) => string;
  private readonly limit: number;
  /** In use order, oldest first. */
  private readonly models = new Map<string, Preview>();
  private disposed = false;

  /** `keyOf` gives the URI as Monaco spells it: PHPantom spells some differently, and Monaco finds a model by its own spelling. */
  public constructor(
    create: (uri: string, text: string) => Preview,
    keyOf: (uri: string) => string,
    limit = PEEK_MODEL_LIMIT
  ) {
    this.create = create;
    this.keyOf = keyOf;
    this.limit = limit;
  }

  /** Gives each file a model that shows its text as just read. */
  public ensure(files: { uri: string; text: string }[]): void {
    // Why: an answer can come after a re-attach, and nothing would dispose a model made then or keep it read-only.
    if (this.disposed) return;
    for (const { uri, text } of files) {
      const key = this.keyOf(uri);
      const model = this.models.get(key);
      model?.show(text);
      // Why delete first: a map keeps the place of a key that is set again, and this one is now the most recent.
      this.models.delete(key);
      this.models.set(key, model ?? this.create(uri, text));
    }
    for (const [key, model] of this.models) {
      if (this.models.size <= this.limit) break;
      this.models.delete(key);
      model.dispose();
    }
  }

  public has(uri: string): boolean {
    return this.models.has(this.keyOf(uri));
  }

  public dispose(): void {
    this.disposed = true;
    const models = [...this.models.values()];
    this.models.clear();
    for (const model of models) model.dispose();
  }
}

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

/**
 * The previews of one editor's peeks: its preview models, and what keeps an editor that shows one read-only.
 * One for the editor: navigation and the code lenses open the same peek.
 */
function peekPreviews(feature: FeatureContext): Disposable & { withPreviews: WithPreviews } {
  const { bridge, ctx } = feature;
  const { monaco } = ctx;
  const create = (uri: string, text: string): Preview => {
    const resource = monaco.Uri.parse(uri);
    // Why check: Monaco throws on a second model for one URI; one made elsewhere is not ours to dispose.
    if (monaco.editor.getModel(resource)) return { dispose: noop, show: noop };
    const model = monaco.editor.createModel(text, languageOfUri(uri), resource);
    // Why not the model's own text: Monaco leaves out a byte order mark and evens out line endings, so it can differ from an unchanged file's.
    let current = text;
    return {
      dispose: () => {
        model.dispose();
      },
      show: (latest) => {
        if (latest === current) return;
        current = latest;
        model.setValue(latest);
      },
    };
  };
  const peekModels = new PeekModels(create, (uri) => monaco.Uri.parse(uri).toString());
  const registered = disposeAll([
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
    }),
  ]);
  const withPreviews: WithPreviews = async (locations, token, keepUnread) => {
    const files = [...new Set(locations.map((location) => location.uri))].filter((uri) =>
      isFileUri(uri)
    );
    // Why the ones that have a preview too: the file may have changed since, and its old text would put the places on the wrong lines.
    const wanted = files.filter(
      (uri) => peekModels.has(uri) || !monaco.editor.getModel(monaco.Uri.parse(uri))
    );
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
  return { ...registered, withPreviews };
}

export { afterPeek, languageOfUri, moreResultsNote, peekBatch, PeekModels, peekPreviews };
