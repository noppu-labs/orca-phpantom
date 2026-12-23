import type { BinaryProvider } from './binary/provider.ts';
import type { Attachments } from './documents/attachments.ts';
import type { EditorPosts } from './documents/editor-posts.ts';
import type { Leases } from './documents/leases.ts';
import type { DocumentRegistry } from './documents/registry.ts';
import type { GitLocator } from './git-locator.ts';
import type { ServerPool } from './lsp/server-pool.ts';
import type { PendingReveals } from './reveals.ts';
import type { StatusReporter } from './status-reporter.ts';

interface LifecycleOptions {
  registry: DocumentRegistry;
  posts: EditorPosts;
  reveals: PendingReveals;
  binaryProvider: BinaryProvider;
  gitLocator: GitLocator;
  serverPool: ServerPool;
  attachments: Attachments;
  leases: Leases;
  statusReporter: StatusReporter;
}

class Lifecycle {
  private readonly registry: DocumentRegistry;
  private readonly posts: EditorPosts;
  private readonly reveals: PendingReveals;
  private readonly binaryProvider: BinaryProvider;
  private readonly gitLocator: GitLocator;
  private readonly serverPool: ServerPool;
  private readonly attachments: Attachments;
  private readonly leases: Leases;
  private readonly statusReporter: StatusReporter;

  public constructor({
    registry,
    posts,
    reveals,
    binaryProvider,
    gitLocator,
    serverPool,
    attachments,
    leases,
    statusReporter,
  }: LifecycleOptions) {
    this.registry = registry;
    this.posts = posts;
    this.reveals = reveals;
    this.binaryProvider = binaryProvider;
    this.gitLocator = gitLocator;
    this.serverPool = serverPool;
    this.attachments = attachments;
    this.leases = leases;
    this.statusReporter = statusReporter;
  }

  /** Stops every server; open editors are told `restarting` and re-attach, which starts them again. */
  public async restart(): Promise<number> {
    const entries = this.serverPool.entries();
    // oxlint-disable-next-line unicorn/no-useless-spread -- iterates a copy, as before, so the loop never depends on how a Map iterator behaves while forget() deletes from it
    for (const doc of this.registry.all()) {
      this.registry.forget(doc.docId);
      this.posts.status({ docId: doc.docId, panel: doc.panel }, { state: 'restarting' });
    }
    this.registry.clear();
    this.serverPool.empty();
    this.reveals.clear();
    this.binaryProvider.forget();
    // Why: someone who installed Git after seeing the log line expects a restart to look again.
    this.gitLocator.forget();
    await this.serverPool.stop(entries);
    this.statusReporter.update();
    return entries.filter((entry) => entry.state.phase !== 'error').length;
  }

  public async dispose(): Promise<void> {
    this.leases.dispose();
    this.statusReporter.dispose();
    this.posts.dispose();
    this.registry.clear();
    this.attachments.clear();
    await this.serverPool.dispose();
  }
}

export { Lifecycle };
export type { LifecycleOptions };
