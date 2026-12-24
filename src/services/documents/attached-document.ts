import type { PluginRequests } from 'orca';

import { messageOf } from '../../utils/errors.ts';
import { fitAnswer } from '../fit-answer.ts';
import type { WorkspaceRow } from '../locate/workspaces.ts';
import { DocumentMirror } from '../lsp/mirror.ts';
import { sendChange, sendFull, type SharedFile } from '../lsp/open-files.ts';
import type { PoolEntry } from '../lsp/server-pool.ts';
import type { PhpantomServer } from '../lsp/server.ts';

type ChangeInput = Pick<
  PluginRequests['phpantom.change']['input'],
  'changes' | 'length' | 'version'
>;

type RequestParams = PluginRequests['phpantom.request']['input']['params'];

interface AttachedDocumentInit {
  docId: string;
  panel: string;
  uri: string;
  path: string;
  root: string;
  workspace: WorkspaceRow;
  entry: PoolEntry;
  server: PhpantomServer;
  file: SharedFile;
  text: string;
  lastSeen?: number;
}

class AttachedDocument {
  public readonly docId: string;
  public panel: string;
  public readonly uri: string;
  public readonly path: string;
  public readonly root: string;
  public readonly workspace: WorkspaceRow;
  public readonly entry: PoolEntry;
  /** The server it attached to, which may no longer be `entry.server`. */
  public readonly server: PhpantomServer;
  public readonly file: SharedFile;
  /** The editor's version, which restarts at 1 on a resync. */
  public version: number;
  public mirror: DocumentMirror;
  public needsResync: boolean;
  public diagnostics: number;
  /** When its editor was last heard from; see `leaseMs`. */
  public lastSeen: number;

  public constructor(init: AttachedDocumentInit) {
    this.docId = init.docId;
    this.panel = init.panel;
    this.uri = init.uri;
    this.path = init.path;
    this.root = init.root;
    this.workspace = init.workspace;
    this.entry = init.entry;
    this.server = init.server;
    this.file = init.file;
    this.version = 1;
    this.mirror = new DocumentMirror(init.text);
    this.needsResync = false;
    this.diagnostics = init.file.diagnostics?.length ?? 0;
    this.lastSeen = init.lastSeen ?? 0;
  }

  public change(input: ChangeInput): { ok: true } | { resync: true } {
    if (this.needsResync || input.version !== this.version + 1) {
      return { resync: true };
    }
    const before = this.mirror.text;
    this.mirror.apply(input.changes);
    if (this.mirror.length !== input.length) {
      this.needsResync = true;
      return { resync: true };
    }
    this.version = input.version;
    const { file } = this;
    const after = this.mirror.text;
    // Why no compare for a lone holder: nobody else moves PHPantom's copy, so it is this document's text.
    // With several, `===` on the same string is a pointer check; lengths that differ fail at once.
    if (file.holders.size === 1 || before === file.text) {
      sendChange(this.server, file, input.changes, after);
    } else if (after !== file.text) {
      // PHPantom holds another tab's text: this edit would land on the wrong text, so send the whole of it.
      sendFull(this.server, file, after);
    }
    // Otherwise the other tab already sent this same result.
    return { ok: true };
  }

  public resync(text: string, panel: string): void {
    this.mirror = new DocumentMirror(text);
    this.version = 1;
    this.needsResync = false;
    this.panel = panel;
  }

  /** Sets PHPantom's copy of this document's file to this document's mirror text. */
  public sendText(): void {
    sendFull(this.server, this.file, this.mirror.text);
  }

  /** Asks PHPantom about this document's text; the answer comes back cut to what Orca takes. */
  public async request(
    method: string,
    input: RequestParams,
    signal: AbortSignal
  ): Promise<PluginRequests['phpantom.request']['output']> {
    if (this.needsResync) {
      // Its copy failed the length check: an answer now would be about text the editor does not have.
      return { error: 'the document is being sent again' };
    }
    // Why: several documents can hold one file, and PHPantom holds whichever sent last.
    // Positions in the question, and edits in the answer, are this document's.
    this.sendText();
    const params = method.startsWith('textDocument/')
      ? { ...input, textDocument: { uri: this.uri } }
      : input;
    let result: unknown;
    try {
      result = (await this.server.request(method, params, signal)) ?? null;
    } catch (error) {
      // Why: a request that failed because its server died is a detach, not an answer from PHPantom.
      return this.server.alive ? { error: messageOf(error) } : { detached: true };
    }
    return fitAnswer(method, result);
  }
}

export { AttachedDocument };
export type { AttachedDocumentInit, ChangeInput };
