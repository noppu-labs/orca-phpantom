import type { Language } from '../../protocol.ts';
import { uriKey } from '../../utils/uri.ts';
import type { PhpantomServer } from './server.ts';

/** One file as PHPantom knows it, and the documents attached to it. */
interface SharedFile {
  uri: string;
  /** Changed only by `OpenFiles`, which closes the file when the last one leaves. */
  holders: ReadonlySet<string>;
  /** The text PHPantom holds now. Each holder's edits are computed against its own copy, so they are
   *  forwarded only when that copy is this text. */
  text: string;
  /** What PHPantom is told; it only rises, so a resync never sends PHPantom an older version. */
  version: number;
  /** What PHPantom last published for it: a document joining with the same text gets nothing newer. */
  diagnostics: unknown[] | null;
}

/** A shared file as `OpenFiles` itself sees it. */
interface HeldFile extends SharedFile {
  holders: Set<string>;
}

/** Forwards an edit made against `file.text`; `after` is the text it gives. */
function sendChange(
  server: PhpantomServer,
  file: SharedFile,
  contentChanges: unknown[],
  after: string
): void {
  file.text = after;
  file.version += 1;
  server.notify('textDocument/didChange', {
    contentChanges,
    textDocument: { uri: file.uri, version: file.version },
  });
}

/** Sets PHPantom's copy to `text`, unless it already is. */
function sendFull(server: PhpantomServer, file: SharedFile, text: string): void {
  if (text === file.text) {
    return;
  }
  sendChange(server, file, [{ text }], text);
}

/** PHPantom's open files: each opens with its first document and closes with its last. */
class OpenFiles {
  /** By `uriKey`: two documents of one file share a single didOpen. */
  private readonly files = new Map<string, HeldFile>();

  /** Gives a document the server's copy of its file, opened in PHPantom unless another document holds it already. */
  public join(
    server: PhpantomServer,
    docId: string,
    { uri, text, language }: { uri: string; text: string; language: Language }
  ): SharedFile {
    const key = uriKey(uri);
    let file = this.files.get(key);
    if (file) {
      // Another document already holds this file: PHPantom gets this one's text, not a second didOpen.
      sendFull(server, file, text);
    } else {
      file = { diagnostics: null, holders: new Set(), text, uri, version: 1 };
      this.files.set(key, file);
      server.notify('textDocument/didOpen', {
        textDocument: { languageId: language, text, uri, version: 1 },
      });
    }
    file.holders.add(docId);
    return file;
  }

  public find(uri: string): SharedFile | undefined {
    return this.files.get(uriKey(uri));
  }

  /** Takes a document off its file, closes the file when that was the last one, and answers who still holds it. */
  public leave(server: PhpantomServer, docId: string, uri: string): string[] {
    const key = uriKey(uri);
    const file = this.files.get(key);
    if (!file) {
      return [];
    }
    file.holders.delete(docId);
    if (file.holders.size === 0) {
      this.files.delete(key);
      server.notify('textDocument/didClose', { textDocument: { uri: file.uri } });
    }
    return [...file.holders];
  }

  public clear(): void {
    this.files.clear();
  }
}

export { OpenFiles, sendChange, sendFull };
export type { SharedFile };
