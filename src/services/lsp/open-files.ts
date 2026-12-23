import type { Language } from '../../protocol.ts';
import { uriKey } from '../../utils/uri.ts';
import type { PhpantomServer } from './server.ts';

/** One file as PHPantom knows it, and the documents attached to it. */
interface SharedFile {
  uri: string;
  holders: Set<string>;
  /** The text PHPantom holds now. Each holder's edits are computed against its own copy, so they are
   *  forwarded only when that copy is this text. */
  text: string;
  /** What PHPantom is told; it only rises, so a resync never sends PHPantom an older version. */
  version: number;
  /** What PHPantom last published for it: a document joining with the same text gets nothing newer. */
  diagnostics: unknown[] | null;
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

class OpenFiles {
  /** Open files by `uriKey`: two documents of one file share a single didOpen. */
  private readonly files = new Map<string, SharedFile>();

  /** The server's copy of a file, opened in PHPantom unless another document holds it already. */
  public hold(server: PhpantomServer, uri: string, text: string, language: Language): SharedFile {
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
    return file;
  }

  public find(uri: string): SharedFile | undefined {
    return this.files.get(uriKey(uri));
  }

  public release(server: PhpantomServer, file: SharedFile): void {
    this.files.delete(uriKey(file.uri));
    server.notify('textDocument/didClose', { textDocument: { uri: file.uri } });
  }

  public clear(): void {
    this.files.clear();
  }
}

export { OpenFiles, sendChange, sendFull };
export type { SharedFile };
