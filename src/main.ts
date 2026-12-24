import type { OrcaWorkerApi } from 'orca/worker';

import { MS_PER_MINUTE } from './constants/units.ts';
// oxlint-disable-next-line import/no-unassigned-import -- brings in the declare module 'orca' block that types the phpantom.* requests; the file has no runtime value
import './protocol.ts';
import { CommandsController } from './controllers/commands.ts';
import { DocumentsController } from './controllers/documents.ts';
import { GitController } from './controllers/git.ts';
import { LspRequestsController } from './controllers/lsp-requests.ts';
import { NavigationController } from './controllers/navigation.ts';
import { BinaryProvider } from './services/binary/provider.ts';
import { resolveBinary } from './services/binary/resolve.ts';
import { DocumentGit } from './services/document-git.ts';
import { Attachments } from './services/documents/attachments.ts';
import { EditorPosts } from './services/documents/editor-posts.ts';
import { DocumentLanes } from './services/documents/lanes.ts';
import { Leases } from './services/documents/leases.ts';
import { DocumentRegistry } from './services/documents/registry.ts';
import { serverEvents } from './services/documents/server-events.ts';
import { GitLocator } from './services/git-locator.ts';
import type { WorkerHost } from './services/host.ts';
import { Lifecycle } from './services/lifecycle.ts';
import { DocumentLocator } from './services/locate/document-locator.ts';
import type { WorkspaceRow } from './services/locate/workspaces.ts';
import { ServerPool } from './services/lsp/server-pool.ts';
import { PhpantomServer, type ServerEvents } from './services/lsp/server.ts';
import { Navigator } from './services/navigator.ts';
import { Outbox } from './services/outbox.ts';
import { PendingReveals } from './services/reveals.ts';
import { StatusReporter, type StatusSnapshot } from './services/status-reporter.ts';
import { StatusSummary } from './services/status-summary.ts';
import { aggregate, renderStatus, type StatusBarUpdate } from './services/status.ts';

// Why a short cache: every open lists the workspaces, and a few seconds old is fresh enough.
const WORKSPACE_LIST_TTL_MS = 10_000;
const IDLE_MINUTES = 10;
const IDLE_MS = IDLE_MINUTES * MS_PER_MINUTE;
// Why a lease: an editor frame that remounts (Orca does on every tab show) or dies never sends its close.
// The editor pings every 20 s; three minutes is nine missed pings, room for a busy or throttled frame.
const LEASE_MINUTES = 3;
const LEASE_MS = LEASE_MINUTES * MS_PER_MINUTE;
const SWEEP_MS = 15_000;

interface WorkerOptions {
  resolve?: typeof resolveBinary;
  createServer?: (executable: string, root: string, events: ServerEvents) => PhpantomServer;
  /** Where Git is; tests replace it. Defaults to a lookup in the absolute PATH folders and the usual ones. */
  findGit?: () => Promise<string | null>;
  idleMs?: number;
  /** A document not heard from (open, change, request, navigate, peek, ping) for this long is released. */
  leaseMs?: number;
  /** How often to look for such documents. */
  sweepMs?: number;
  /** The clock for leases and the binary-failure cache; tests drive it. */
  now?: () => number;
}

interface Worker {
  documents: DocumentsController;
  requests: LspRequestsController;
  navigation: NavigationController;
  git: GitController;
  commands: CommandsController;
  leases: Leases;
  binary: BinaryProvider;
  session: string;
  dispose: () => Promise<void>;
}

function createWorker(host: WorkerHost, options: WorkerOptions = {}): Worker {
  const now = options.now ?? Date.now;
  const log = (message: string): void => {
    host.log(message);
  };
  const posts = new EditorPosts(
    new Outbox((event, payload, postOptions) => {
      host.post(event, payload, postOptions);
    })
  );
  const registry = new DocumentRegistry({ now: () => now(), posts });
  const reveals = new PendingReveals();
  const locator = new DocumentLocator({
    listWorkspaces: async (listOptions) => host.listWorkspaces(listOptions),
    openPaths: () => registry.all().map((doc) => doc.path),
    pendingPaths: () => reveals.paths(),
  });
  const statusReporter = new StatusReporter({
    log,
    send: (update) => {
      host.status(update);
    },
    snapshot,
  });
  const binaryProvider = new BinaryProvider({
    log,
    now: () => now(),
    onChange: () => {
      statusReporter.update();
    },
    resolve: options.resolve ?? resolveBinary,
    settings: async () => host.settings(),
  });
  const createServer =
    options.createServer ??
    ((executable, root, events) => new PhpantomServer({ events, executable, root }));
  const serverPool = new ServerPool({
    binary: async () => binaryProvider.get(),
    createServer,
    idleMs: options.idleMs ?? IDLE_MS,
    log,
    onChange: () => {
      statusReporter.update();
    },
    sink: serverEvents(registry, posts),
  });
  function snapshot(): StatusSnapshot {
    const binary = binaryProvider.snapshot();
    return {
      downloading: binary.downloading,
      error: binary.error,
      resolved:
        binary.resolved === null
          ? null
          : { source: binary.resolved.source, version: binary.resolved.version },
      servers: serverPool.entries().map((entry) => entry.state),
    };
  }
  const gitLocator = new GitLocator({
    ...(options.findGit === undefined ? {} : { find: options.findGit }),
    log,
  });
  const lanes = new DocumentLanes();
  const attachments = new Attachments({
    lanes,
    locator,
    pool: serverPool,
    posts,
    registry,
    reveals,
  });
  const leases = new Leases({
    attachments,
    lanes,
    leaseMs: options.leaseMs ?? LEASE_MS,
    log,
    now: () => now(),
    registry,
    sweepMs: options.sweepMs ?? SWEEP_MS,
  });
  const documents = new DocumentsController({ attachments, registry });
  const requests = new LspRequestsController({ registry });
  const git = new GitController({ documentGit: new DocumentGit({ gitLocator, registry }) });
  const navigator = new Navigator({
    listWorkspaces: async (listOptions) => host.listWorkspaces(listOptions),
    log,
    openEditor: async (workspaceId, path) => host.openEditor(workspaceId, path),
    posts,
    registry,
    reveals,
  });
  const navigation = new NavigationController({ navigator, registry });
  const lifecycle = new Lifecycle({
    attachments,
    binaryProvider,
    gitLocator,
    leases,
    posts,
    registry,
    reveals,
    serverPool,
    statusReporter,
  });
  const statusSummary = new StatusSummary({ binaryProvider, registry, serverPool });
  const commands = new CommandsController({ lifecycle, statusSummary });
  return {
    binary: binaryProvider,
    commands,
    dispose: async () => {
      await lifecycle.dispose();
    },
    documents,
    git,
    leases,
    navigation,
    requests,
    session: registry.session,
  };
}

let worker: Worker | null = null;

/** The settings as the worker takes them: a blank path is no path, and downloads are on unless turned off. */
function readSettings(values: Record<string, unknown>): {
  phpantomPath: string;
  allowDownload: boolean;
} {
  return {
    allowDownload: values.allowDownload !== false,
    phpantomPath: typeof values.phpantomPath === 'string' ? values.phpantomPath.trim() : '',
  };
}

async function deactivate(): Promise<void> {
  const active = worker;
  worker = null;
  await active?.dispose();
}

export { createWorker, deactivate, readSettings };
export type { Worker, WorkerOptions };

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  let workspaces: { rows: Promise<WorkspaceRow[]>; at: number } | null = null;
  const status = (update: StatusBarUpdate): void => {
    orca.host.call('statusBar.update', update).catch((error: unknown) => {
      orca.log(`status bar update failed: ${String(error)}`);
    });
  };
  const host: WorkerHost = {
    async listWorkspaces(options) {
      if (
        options?.fresh === true ||
        !workspaces ||
        Date.now() - workspaces.at > WORKSPACE_LIST_TTL_MS
      ) {
        const rows = orca.host.call('workspace.list').then(({ workspaces: list }) =>
          list.map((row): WorkspaceRow => ({
            branch: row.branch,
            hostId: row.hostId,
            id: row.id,
            name: row.name,
            path: row.path,
          }))
        );
        const cached = { at: Date.now(), rows };
        workspaces = cached;
        rows.catch(() => {
          if (workspaces === cached) {
            workspaces = null;
          }
        });
      }
      return workspaces.rows;
    },
    log: (message) => {
      orca.log(message);
    },
    async openEditor(workspaceId, path) {
      await orca.host.call('editor.open', { path, workspaceId });
    },
    post(event, payload, options) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the worker posts the declared phpantom.* events, typed where they are built, and the Outbox carries each payload as unknown
      orca.panels.post(event as 'phpantom.status', payload as never, options);
    },
    async settings() {
      return readSettings(await orca.settings.get());
    },
    status,
  };
  const active = createWorker(host);
  worker = active;

  orca.panels.handle('phpantom.open', async (input, context) =>
    active.documents.open(input, { panel: context.panel.id })
  );
  orca.panels.handle('phpantom.change', async (input) => active.documents.change(input));
  orca.panels.handle('phpantom.request', async (input, context) =>
    active.requests.request(input, context.signal)
  );
  orca.panels.handle('phpantom.close', async (input) => active.documents.close(input));
  orca.panels.handle('phpantom.navigate', async (input) => active.navigation.navigate(input));
  orca.panels.handle('phpantom.gitBaseline', async (input) => active.git.gitBaseline(input));
  orca.panels.handle('phpantom.gitBlame', async (input) => active.git.gitBlame(input));
  orca.panels.handle('phpantom.peek', async (input) => active.navigation.peek(input));
  orca.panels.handle('phpantom.ping', async (input) => active.documents.ping(input));
  orca.commands.register('phpantom.status', () => active.commands.status());
  orca.commands.register('phpantom.restart', async () => active.commands.restart());
  orca.settings.onDidChange(() => {
    active.binary.forget();
  });

  await orca.host.call('statusBar.update', renderStatus(aggregate([]))).catch((error: unknown) => {
    orca.log(`status bar update failed: ${String(error)}`);
  });
}
