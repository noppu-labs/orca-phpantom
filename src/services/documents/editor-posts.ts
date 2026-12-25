import type { LspRange } from '../../protocol.ts';
import { isRecord } from '../../utils/json.ts';
import type { RefreshKind } from '../lsp/server.ts';
import type { Outbox } from '../outbox.ts';

/** A document as posts see it. */
interface PostDocument {
  docId: string;
  panel: string;
}

class EditorPosts {
  private readonly outbox: Outbox;

  public constructor(outbox: Outbox) {
    this.outbox = outbox;
  }

  public diagnostics(doc: PostDocument, list: unknown[]): void {
    this.outbox.send(doc.panel, `diag:${doc.docId}`, 'phpantom.diagnostics', {
      diagnostics: list,
      docId: doc.docId,
      truncated: 0,
    });
  }

  public status(
    doc: PostDocument,
    status: { state: 'restarting' } | { state: 'error'; message: string }
  ): void {
    const payload =
      status.state === 'error'
        ? { docId: doc.docId, message: status.message, state: status.state }
        : { docId: doc.docId, state: status.state };
    this.outbox.send(doc.panel, `status:${doc.docId}`, 'phpantom.status', payload);
  }

  public reveal(doc: PostDocument, range: LspRange): void {
    this.outbox.send(doc.panel, `reveal:${doc.docId}`, 'phpantom.reveal', {
      docId: doc.docId,
      range,
    });
  }

  public refresh(panel: string, kind: RefreshKind): void {
    const key = `refresh:${panel}`;
    const queued = this.outbox.queued(key);
    const kinds = new Set<RefreshKind>(
      isRecord(queued) && Array.isArray(queued.kinds) ? queued.kinds : []
    ).add(kind);
    this.outbox.send(panel, key, 'phpantom.refresh', { kinds: [...kinds] });
  }

  public dropDiagnostics(docId: string): void {
    this.outbox.drop(`diag:${docId}`);
  }

  public dispose(): void {
    this.outbox.dispose();
  }
}

export { EditorPosts };
export type { PostDocument };
