import { pathToFileURL } from 'node:url';

import type { AttachStatus } from '../../protocol.ts';
import type { DocumentLocator, OpenInput } from '../locate/document-locator.ts';
import { sendFull } from '../lsp/open-files.ts';
import type { ServerPool } from '../lsp/server-pool.ts';
import type { PendingReveals } from '../reveals.ts';
import { AttachedDocument } from './attached-document.ts';
import type { EditorPosts } from './editor-posts.ts';
import type { DocumentLanes } from './lanes.ts';
import type { DocumentRegistry } from './registry.ts';

interface AttachmentsOptions {
  registry: DocumentRegistry;
  posts: EditorPosts;
  pool: ServerPool;
  locator: DocumentLocator;
  reveals: PendingReveals;
  lanes: DocumentLanes;
}

class Attachments {
  private readonly registry: DocumentRegistry;
  private readonly posts: EditorPosts;
  private readonly pool: ServerPool;
  private readonly locator: DocumentLocator;
  private readonly reveals: PendingReveals;
  private readonly lanes: DocumentLanes;
  private readonly chunks = new Map<string, string[]>();

  public constructor({ registry, posts, pool, locator, reveals, lanes }: AttachmentsOptions) {
    this.registry = registry;
    this.posts = posts;
    this.pool = pool;
    this.locator = locator;
    this.reveals = reveals;
    this.lanes = lanes;
  }

  public async open(input: OpenInput, panel: string): Promise<AttachStatus> {
    if (input.index === 0) {
      this.chunks.set(input.docId, []);
    }
    const parts = this.chunks.get(input.docId);
    if (!parts || parts.length !== input.index) {
      this.chunks.delete(input.docId);
      return {
        message: `chunk ${input.index} of ${input.docId} arrived out of order`,
        state: 'error',
      };
    }
    parts.push(input.chunk);
    this.registry.seen(input.docId);
    if (!input.last) {
      return { state: 'pending' };
    }
    this.chunks.delete(input.docId);
    const text = parts.join('');
    // Why one lane per document: a re-attach can arrive while the first open is still locating or starting.
    return this.lanes.run(input.docId, async () => this.attach(input, text, panel));
  }

  public async close(docId: string): Promise<{ ok: true }> {
    this.chunks.delete(docId);
    // oxlint-disable-next-line typescript/require-await -- the lane chains the task with then(); a promise-returning task keeps the lane settling as late as it does now
    return this.lanes.run(docId, async () => {
      const doc = this.registry.get(docId);
      if (doc) {
        this.detach(doc);
      }
      return { ok: true };
    });
  }

  public expire(doc: AttachedDocument): void {
    this.chunks.delete(doc.docId);
    this.detach(doc);
  }

  public clear(): void {
    this.chunks.clear();
  }

  private async attach(input: OpenInput, text: string, panel: string): Promise<AttachStatus> {
    const known = this.registry.get(input.docId);
    if (input.resync === true && known?.server.alive === true) {
      known.resync(text, panel);
      this.registry.seen(input.docId);
      known.sendText();
      return {
        capabilities: known.server.capabilities,
        session: this.registry.session,
        state: 'ready',
        uri: known.uri,
      };
    }
    if (known) {
      // Re-attach (perhaps under another workspace): the old server must never post to this docId again.
      this.detach(known);
    }

    const located = await this.locator.locate(input, text);
    if (!located.found) {
      return located.status;
    }
    const { approximate, path, root, workspace } = located;

    const started = await this.pool.serverFor(root);
    if ('error' in started) {
      return { message: started.error, state: 'error' };
    }
    const { entry, server } = started;
    const uri = pathToFileURL(path).href;
    const file = entry.files.hold(server, uri, text, input.language);
    file.holders.add(input.docId);
    this.registry.add(
      new AttachedDocument({
        docId: input.docId,
        entry,
        file,
        panel,
        path,
        root,
        server,
        text,
        uri,
        workspace,
      })
    );
    this.pool.hold(entry, input.docId);
    if (file.diagnostics) {
      this.posts.diagnostics({ docId: input.docId, panel }, file.diagnostics);
    }
    const reveal = this.reveals.take(path);
    return {
      capabilities: server.capabilities,
      session: this.registry.session,
      state: 'ready',
      uri,
      ...(approximate ? { approximate: true as const } : {}),
      ...(reveal ? { reveal } : {}),
    };
  }

  private detach(doc: AttachedDocument): void {
    const { entry, file } = doc;
    file.holders.delete(doc.docId);
    const remaining = [...file.holders]
      .map((docId) => this.registry.get(docId))
      .filter((other) => other !== undefined);
    if (remaining.length > 0) {
      // Why resend: PHPantom holds whatever the leaving document sent last.
      // The one heard from most recently is the tab on screen; the others are frames Orca replaced that hold on until their lease ends.
      // One waiting for its resync has a copy that is not its editor's text, and sends the whole text soon anyway.
      const fresh = remaining.filter((other) => !other.needsResync);
      fresh.sort((left, right) => right.lastSeen - left.lastSeen);
      const [current] = fresh;
      if (current !== undefined) {
        sendFull(doc.server, file, current.mirror.text);
      }
    } else {
      entry.files.release(doc.server, file);
    }
    this.registry.forget(doc.docId);
    this.pool.release(entry, doc.docId);
  }
}

export { Attachments };
export type { AttachmentsOptions };
