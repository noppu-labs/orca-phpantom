// The read-only models that stand for the files a peek or a Cmd-hover previews: Monaco shows only models it has.
// Nothing here takes Monaco, so Node can test it.

import type { Location } from '../lsp/places.ts';
import type { Disposable } from '../lsp/shared.ts';

// The worker reads at most this many files per peek (PEEK_MAX_FILES in src/controllers/router.ts); asking for more only makes the request bigger, and a long list of URIs could pass Orca's 64 KiB request limit.
const PEEK_MAX_FILES = 25;

// Preview models kept at once; each holds a whole file.
const PEEK_MODEL_LIMIT = 30;

/**
 * After a peek: the locations to show, and how many were left out because their file was asked for and
 * not read. `keepUnread` keeps them all: a definition is gone to through the opener, which needs no preview.
 */
function afterPeek(
  locations: Location[],
  asked: string[],
  read: string[],
  keepUnread: boolean
): { shown: Location[]; left: number } {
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

/** The models made for previews, at most `limit` of them; the least recently used goes first. */
class PeekModels {
  private readonly create: (uri: string, text: string) => Disposable;
  private readonly limit: number;
  /** In use order, oldest first. */
  private readonly models = new Map<string, Disposable>();

  public constructor(create: (uri: string, text: string) => Disposable, limit = PEEK_MODEL_LIMIT) {
    this.create = create;
    this.limit = limit;
  }

  public ensure(files: { uri: string; text: string }[]): void {
    for (const file of files) {
      if (this.models.has(file.uri)) {
        this.touch([file.uri]);
        continue;
      }
      this.models.set(file.uri, this.create(file.uri, file.text));
    }
    for (const [uri, model] of this.models) {
      if (this.models.size <= this.limit) break;
      this.models.delete(uri);
      model.dispose();
    }
  }

  /** Marks models an answer uses again as recent, so making the others does not drop them. */
  public touch(uris: string[]): void {
    for (const uri of uris) {
      const model = this.models.get(uri);
      if (!model) continue;
      this.models.delete(uri);
      this.models.set(uri, model);
    }
  }

  public has(uri: string): boolean {
    return this.models.has(uri);
  }

  public dispose(): void {
    const models = [...this.models.values()];
    this.models.clear();
    for (const model of models) model.dispose();
  }
}

export { afterPeek, peekBatch, moreResultsNote, PeekModels };
