import { randomUUID } from 'node:crypto';

import type { AttachedDocument } from './attached-document.ts';
import type { EditorPosts } from './editor-posts.ts';

interface DocumentRegistryOptions {
  posts: EditorPosts;
  now: () => number;
}

class DocumentRegistry {
  public readonly session: string = randomUUID();
  private readonly docs = new Map<string, AttachedDocument>();
  private readonly posts: EditorPosts;
  private readonly now: () => number;

  public constructor({ posts, now }: DocumentRegistryOptions) {
    this.posts = posts;
    this.now = now;
  }

  /** The document when `session` is current and its server alive; finding it renews its lease. */
  public attached(docId: string, session: string): AttachedDocument | null {
    const doc = this.docs.get(docId);
    if (session !== this.session || !doc || !doc.server.alive) {
      return null;
    }
    doc.lastSeen = this.now();
    return doc;
  }

  public seen(docId: string): void {
    const doc = this.docs.get(docId);
    if (doc) {
      doc.lastSeen = this.now();
    }
  }

  public get(docId: string): AttachedDocument | undefined {
    return this.docs.get(docId);
  }

  public all(): AttachedDocument[] {
    return [...this.docs.values()];
  }

  public add(doc: AttachedDocument): void {
    doc.lastSeen = this.now();
    this.docs.set(doc.docId, doc);
  }

  /** Drops a document and the diagnostics still queued for it, so an old attachment never posts them. */
  public forget(docId: string): void {
    this.docs.delete(docId);
    this.posts.dropDiagnostics(docId);
  }

  public clear(): void {
    this.docs.clear();
  }
}

export { DocumentRegistry };
export type { DocumentRegistryOptions };
