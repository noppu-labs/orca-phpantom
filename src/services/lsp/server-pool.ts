import { MS_PER_MINUTE } from '../../constants/units.ts';
import { messageOf } from '../../utils/errors.ts';
import type { Resolution } from '../binary/resolve.ts';
import type { ServerState } from '../status.ts';
import { OpenFiles } from './open-files.ts';
import type { PhpantomServer, RefreshKind, ServerEvents } from './server.ts';

const RESTART_WINDOW_MINUTES = 5;
const RESTART_WINDOW_MS = RESTART_WINDOW_MINUTES * MS_PER_MINUTE;
const MAX_RESTARTS = 3;

interface PoolEntry {
  root: string;
  server: PhpantomServer | null;
  starting: Promise<PhpantomServer> | null;
  state: ServerState;
  docs: Set<string>;
  files: OpenFiles;
  /** When this root was restarted after a crash, for the 3-in-5-minutes budget. */
  restarts: number[];
  crashed: boolean;
  idle: ReturnType<typeof setTimeout> | null;
}

interface ServerEventSink {
  diagnostics: (entry: PoolEntry, uri: string, list: unknown[]) => void;
  exited: (entry: PoolEntry, message: string) => void;
  refresh: (entry: PoolEntry, kind: RefreshKind) => void;
}

interface ServerPoolOptions {
  binary: () => Promise<Resolution>;
  sink: ServerEventSink;
  createServer: (executable: string, root: string, events: ServerEvents) => PhpantomServer;
  idleMs: number;
  log: (message: string) => void;
  onChange: () => void;
}

class ServerPool {
  private readonly binary: () => Promise<Resolution>;
  private readonly sink: ServerEventSink;
  private readonly createServer: (
    executable: string,
    root: string,
    events: ServerEvents
  ) => PhpantomServer;
  private readonly idleMs: number;
  private readonly log: (message: string) => void;
  private readonly onChange: () => void;
  private readonly pool = new Map<string, PoolEntry>();
  private disposed = false;

  public constructor({ binary, sink, createServer, idleMs, log, onChange }: ServerPoolOptions) {
    this.binary = binary;
    this.sink = sink;
    this.createServer = createServer;
    this.idleMs = idleMs;
    this.log = log;
    this.onChange = onChange;
  }

  public async serverFor(
    root: string
  ): Promise<{ entry: PoolEntry; server: PhpantomServer } | { error: string }> {
    let entry = this.pool.get(root);
    if (entry?.server?.alive === true) {
      return { entry, server: entry.server };
    }
    let starting: Promise<PhpantomServer>;
    // Why everything up to `starting` is synchronous: two opens of one root must share one child.
    if (entry !== undefined && entry.starting !== null) {
      ({ starting } = entry);
    } else {
      if (entry?.crashed === true) {
        const now = Date.now();
        entry.restarts = entry.restarts.filter((at) => at > now - RESTART_WINDOW_MS);
        if (entry.restarts.length >= MAX_RESTARTS) {
          return {
            error:
              `PHPantom stopped ${MAX_RESTARTS + 1} times in 5 minutes for ${root}; run "PHPantom: Restart language servers" to try again. ${entry.state.message ?? ''}`.trim(),
          };
        }
        entry.restarts.push(now);
      }
      if (!entry) {
        entry = {
          crashed: false,
          docs: new Set(),
          files: new OpenFiles(),
          idle: null,
          restarts: [],
          root,
          server: null,
          starting: null,
          state: { phase: 'starting' },
        };
        this.pool.set(root, entry);
      }
      const target = entry;
      target.crashed = false;
      starting = this.start(target).finally(() => {
        target.starting = null;
      });
      target.starting = starting;
    }
    try {
      return { entry, server: await starting };
    } catch (error) {
      return { error: messageOf(error) };
    }
  }

  public hold(entry: PoolEntry, docId: string): void {
    entry.docs.add(docId);
    this.cancelIdle(entry);
  }

  public release(entry: PoolEntry, docId: string): void {
    entry.docs.delete(docId);
    if (entry.docs.size === 0 && this.pool.get(entry.root) === entry) {
      this.scheduleIdle(entry);
    }
  }

  public entries(): PoolEntry[] {
    return [...this.pool.values()];
  }

  /** Takes every entry out and stops nothing. */
  public empty(): PoolEntry[] {
    const entries = [...this.pool.values()];
    this.pool.clear();
    return entries;
  }

  /** Stops every entry at once; a failed stop is logged. */
  public async stop(entries: PoolEntry[]): Promise<void> {
    await Promise.all(entries.map(async (entry) => this.stopEntry(entry)));
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    await this.stop(this.empty());
  }

  private async start(entry: PoolEntry): Promise<PhpantomServer> {
    entry.state = { phase: 'starting' };
    this.onChange();
    const resolution = await this.binary();
    if (!resolution.ok) {
      if (this.pool.get(entry.root) === entry) {
        this.pool.delete(entry.root);
      }
      this.onChange();
      throw new Error(resolution.message);
    }
    if (this.disposed || this.pool.get(entry.root) !== entry) {
      throw new Error('PHPantom was stopped');
    }
    let current: PhpantomServer | null = null;
    const server = this.createServer(
      resolution.path,
      entry.root,
      this.eventsFor(entry, () => current)
    );
    current = server;
    entry.server = server;
    entry.files.clear();
    this.log(`Starting PHPantom ${resolution.version} for ${entry.root}`);
    try {
      await server.start();
    } catch (error) {
      if (entry.server === server) {
        entry.server = null;
        entry.crashed = true;
        entry.state = { message: `PHPantom could not start: ${messageOf(error)}`, phase: 'error' };
      }
      this.log(`PHPantom could not start for ${entry.root}: ${messageOf(error)}`);
      this.onChange();
      throw error;
    }
    if (this.disposed || this.pool.get(entry.root) !== entry || entry.server !== server) {
      await server.stop().catch(() => {});
      throw new Error('PHPantom was stopped');
    }
    this.log(`PHPantom ${resolution.version} started for ${entry.root}`);
    this.onChange();
    return server;
  }

  private eventsFor(entry: PoolEntry, current: () => PhpantomServer | null): ServerEvents {
    // Why a guard: these run from the server's output, its exit and timers, where a throw would end the worker.
    const guard =
      <Args extends unknown[]>(name: string, handler: (...args: Args) => void) =>
      (...args: Args): void => {
        try {
          if (name === 'log' || (current() !== null && current() === entry.server)) {
            handler(...args);
          }
        } catch (error) {
          this.log(`PHPantom ${name} handler failed: ${messageOf(error)}`);
        }
      };
    return {
      diagnostics: guard('diagnostics', (uri: string, diagnostics: unknown[]) => {
        this.sink.diagnostics(entry, uri, diagnostics);
      }),
      exit: guard('exit', (reason: string) => {
        const message = `PHPantom stopped: ${reason}`;
        entry.server = null;
        entry.crashed = true;
        entry.state = { message, phase: 'error' };
        this.cancelIdle(entry);
        this.sink.exited(entry, message);
        entry.docs.clear();
        entry.files.clear();
        this.log(`${message} (${entry.root})`);
        this.onChange();
      }),
      log: guard('log', (message: string) => {
        this.log(`PHPantom (${entry.root}): ${message}`);
      }),
      progress: guard('progress', (state: ServerState) => {
        entry.state = state;
        this.onChange();
      }),
      refresh: guard('refresh', (kind: RefreshKind) => {
        this.sink.refresh(entry, kind);
      }),
    };
  }

  private scheduleIdle(entry: PoolEntry): void {
    if (entry.idle) {
      return;
    }
    entry.idle = setTimeout(() => {
      entry.idle = null;
      if (entry.docs.size > 0 || this.pool.get(entry.root) !== entry || entry.starting !== null) {
        return;
      }
      this.pool.delete(entry.root);
      this.log(`Stopping the idle PHPantom for ${entry.root}`);
      void this.stopEntry(entry).then(() => {
        this.onChange();
      });
    }, this.idleMs);
    entry.idle.unref?.();
  }

  private cancelIdle(entry: PoolEntry): void {
    if (entry.idle) {
      clearTimeout(entry.idle);
      entry.idle = null;
    }
  }

  private async stopEntry(entry: PoolEntry): Promise<void> {
    this.cancelIdle(entry);
    const { server } = entry;
    entry.server = null;
    try {
      await server?.stop();
    } catch (error) {
      this.log(`PHPantom did not stop cleanly for ${entry.root}: ${messageOf(error)}`);
    }
  }
}

export { ServerPool };
export type { PoolEntry, ServerEventSink, ServerPoolOptions };
