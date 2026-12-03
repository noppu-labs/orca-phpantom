// One `phpantom_lsp --stdio` child for one composer root: starts it, answers the requests it makes of the client, turns its notifications into typed events, and reports when it goes away.
import { spawn, type ChildProcess } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { isRecord } from '../../utils/json.ts';
import type { ServerState } from '../status.ts';
import { CLIENT_CAPABILITIES } from './capabilities.ts';
import { FileWatch, parseWatchers } from './file-watch.ts';
import { RpcConnection } from './jsonrpc.ts';
import type { WatchTree } from './tree-watch.ts';

type RefreshKind = 'semanticTokens' | 'inlayHints' | 'codeLens' | 'diagnostics';

interface ServerEvents {
  diagnostics: (uri: string, diagnostics: unknown[]) => void;
  progress: (state: ServerState) => void;
  refresh: (kind: RefreshKind) => void;
  log: (message: string) => void;
  exit: (reason: string) => void;
}

interface PhpantomServerOptions {
  executable: string;
  root: string;
  events: ServerEvents;
  spawnImpl?: typeof spawn;
  initializeTimeoutMs?: number;
  /** How the project folder is watched for the file watchers PHPantom registers. */
  watchTree?: WatchTree;
}

// Why 60 s: the first index of a large project can take that long before `initialize` is answered.
const INITIALIZE_TIMEOUT_MS = 60_000;
const STDERR_LINES_KEPT = 8;
const SHUTDOWN_WAIT_MS = 2000;
const KILL_WAIT_MS = 2000;
const CLOSE_WAIT_MS = 1000;

const WATCHED_FILES = 'workspace/didChangeWatchedFiles';

const REFRESH_KINDS: Record<string, RefreshKind> = {
  'workspace/codeLens/refresh': 'codeLens',
  'workspace/diagnostic/refresh': 'diagnostics',
  'workspace/inlayHint/refresh': 'inlayHints',
  'workspace/semanticTokens/refresh': 'semanticTokens',
};

interface ProgressValue {
  kind?: string;
  percentage?: number;
}

// The params of the notifications PHPantom sends, with the fields LSP gives them.
const isPublishDiagnostics = (params: unknown): params is { uri: string; diagnostics: unknown[] } =>
  isRecord(params);
const isProgress = (params: unknown): params is { token: string | number; value: ProgressValue } =>
  isRecord(params);
const isLogMessage = (params: unknown): params is { type: number; message: string } =>
  isRecord(params);

/** Throws for a notification sent with no params at all; the connection reports it. */
function requireParams(method: string, params: unknown): void {
  if (params === null || params === undefined) throw new TypeError(`${method} without params`);
}

async function delay(ms: number): Promise<'timeout'> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve('timeout');
    }, ms).unref();
  });
}

class PhpantomServer {
  public capabilities: Record<string, unknown> = {};
  private readonly options: PhpantomServerOptions;
  private readonly stderrTail: string[] = [];
  private readonly openTokens = new Set<string>();
  private child: ChildProcess | null = null;
  private rpc: RpcConnection | null = null;
  private fileWatch: FileWatch | null = null;
  private started = false;
  private finished = false;
  private stopping = false;
  private exitInfo = 'stopped (code unknown)';
  private resolveExited: () => void = () => {};
  private exited: Promise<void> = Promise.resolve();

  public constructor(options: PhpantomServerOptions) {
    this.options = options;
  }

  public get alive(): boolean {
    return this.started && !this.finished;
  }

  public async start(): Promise<void> {
    const { executable, root, events } = this.options;
    const launch = this.options.spawnImpl ?? spawn;
    const child = launch(executable, ['--stdio'], {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    const { stdin } = child;
    const { stdout } = child;
    const { stderr } = child;
    // Why compare: the types say the pipes are there, but a child that failed to spawn has none.
    if (
      stdin === null ||
      stdin === undefined ||
      stdout === null ||
      stdout === undefined ||
      stderr === null ||
      stderr === undefined
    ) {
      child.kill();
      throw new Error('could not open the language server pipes');
    }
    const rpc = new RpcConnection(
      (frame) => {
        stdin.write(frame);
      },
      {
        onError: (message) => {
          events.log(`PHPantom sent something unexpected: ${message}`);
        },
        onNotification: (method, params) => {
          this.onNotification(method, params);
        },
        onRequest: (method, params) => this.onRequest(method, params),
      }
    );
    this.rpc = rpc;
    stdout.on('data', (chunk: Buffer) => {
      rpc.feed(chunk);
    });
    stderr.on('data', (chunk: Buffer) => {
      this.stderrTail.push(...chunk.toString('utf8').split(/\r?\n/u).filter(Boolean));
      this.stderrTail.splice(0, Math.max(0, this.stderrTail.length - STDERR_LINES_KEPT));
    });
    // Why: writing to a child that just died raises EPIPE here; that is the exit, not a second failure.
    stdin.on('error', () => {});
    this.exited = new Promise((resolve) => {
      this.resolveExited = resolve;
    });
    child.on('error', (error) => {
      this.finish(`could not start: ${error.message}`);
    });
    // Why 'close' and not 'exit': at 'exit' the pipes may still hold unread output, so the stderr tail could be empty or cut.
    child.on('exit', (code, signal) => {
      this.exitInfo = `stopped (${signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`})`;
      // Why a fallback: a grandchild holding the pipes can keep 'close' from ever coming.
      setTimeout(() => {
        this.destroyPipes();
        this.finish(this.exitInfo);
      }, CLOSE_WAIT_MS).unref();
    });
    child.on('close', () => {
      this.finish(this.exitInfo);
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const rootUri = pathToFileURL(root).href;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('did not answer initialize in time'));
        }, this.options.initializeTimeoutMs ?? INITIALIZE_TIMEOUT_MS);
        timer.unref();
      });
      const result = await Promise.race([
        rpc.request('initialize', {
          capabilities: CLIENT_CAPABILITIES,
          clientInfo: { name: 'orca-phpantom', version: '0.3.2' },
          processId: process.pid,
          rootUri,
          workspaceFolders: [
            { name: root.split(/[\\/]/u).filter(Boolean).pop() ?? 'workspace', uri: rootUri },
          ],
        }),
        timeout,
      ]);
      // Why only an object: any other value offers nothing, as {} does.
      this.capabilities =
        isRecord(result) && isRecord(result.capabilities) ? result.capabilities : {};
      rpc.notify('initialized', {});
      this.started = true;
      if (this.finished) {
        throw new Error('the language server exited during startup');
      }
      if (this.openTokens.size === 0) {
        events.progress({ phase: 'ready' });
      }
    } catch (error) {
      this.stopping = true;
      rpc.close('failed to start');
      await this.terminate();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  public notify(method: string, params: unknown): void {
    if (this.alive) {
      this.rpc?.notify(method, params);
    }
  }

  public async request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    if (!this.alive || !this.rpc) {
      throw new Error('the language server is not running');
    }
    return this.rpc.request(method, params, signal);
  }

  /** `shutdown` (2 s cap), `exit`, close stdin, kill if it is still there 2 s later. Does not report an exit event. */
  public async stop(): Promise<void> {
    const { child, rpc } = this;
    if (!child || !rpc) {
      return;
    }
    this.stopping = true;
    this.closeFileWatch();
    if (this.alive) {
      await Promise.race([rpc.request('shutdown', null).catch(() => {}), delay(SHUTDOWN_WAIT_MS)]);
      rpc.notify('exit', null);
    }
    await this.terminate();
    rpc.close('stopped');
  }

  /** Close stdin, give the child 2 s to leave, then SIGKILL; if even that is not seen, drop the pipes and give up on it. */
  private async terminate(): Promise<void> {
    const { child } = this;
    if (!child) {
      return;
    }
    child.stdin?.end();
    if ((await Promise.race([this.exited, delay(KILL_WAIT_MS)])) === 'timeout') {
      child.kill('SIGKILL');
      if ((await Promise.race([this.exited, delay(KILL_WAIT_MS)])) === 'timeout') {
        this.destroyPipes();
        this.finish('killed');
      }
    }
  }

  private destroyPipes(): void {
    this.child?.stdin?.destroy();
    this.child?.stdout?.destroy();
    this.child?.stderr?.destroy();
  }

  private finish(reason: string): void {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.closeFileWatch();
    this.resolveExited();
    this.rpc?.close(reason);
    if (this.started && !this.stopping) {
      const tail = this.stderrTail.length > 0 ? `: ${this.stderrTail.join(' | ')}` : '';
      this.options.events.exit(`${reason}${tail}`);
    }
  }

  private onRequest(method: string, params: unknown): unknown {
    switch (method) {
      case 'workspace/configuration': {
        const items = isRecord(params) ? params.items : undefined;
        return Array.isArray(items) ? items.map(() => null) : [];
      }
      case 'workspace/applyEdit': {
        return { applied: false };
      }
      case 'client/registerCapability': {
        this.registerWatchers(params);
        return null;
      }
      case 'client/unregisterCapability': {
        this.unregisterWatchers(params);
        return null;
      }
      default: {
        const kind = REFRESH_KINDS[method];
        if (kind) {
          this.options.events.refresh(kind);
        }
        return null;
      }
    }
  }

  /** Starts watching the project for the `workspace/didChangeWatchedFiles` registrations among `params`. */
  private registerWatchers(params: unknown): void {
    const registrations = isRecord(params) ? params.registrations : undefined;
    if (!Array.isArray(registrations) || this.finished || this.stopping) {
      return;
    }
    for (const registration of registrations) {
      if (
        isRecord(registration) &&
        registration.method === WATCHED_FILES &&
        typeof registration.id === 'string'
      ) {
        this.fileWatch ??= new FileWatch({
          log: this.options.events.log,
          root: this.options.root,
          send: (changes) => {
            this.notify(WATCHED_FILES, { changes });
          },
          watchTree: this.options.watchTree,
        });
        this.fileWatch.register(registration.id, parseWatchers(registration.registerOptions));
      }
    }
  }

  private unregisterWatchers(params: unknown): void {
    // Why both spellings: LSP 3 names the field `unregisterations`, and a server may fix the typo.
    const list = isRecord(params) ? (params.unregisterations ?? params.unregistrations) : undefined;
    if (!Array.isArray(list)) {
      return;
    }
    for (const unregistration of list) {
      if (isRecord(unregistration) && typeof unregistration.id === 'string') {
        this.fileWatch?.unregister(unregistration.id);
      }
    }
  }

  private closeFileWatch(): void {
    this.fileWatch?.close();
    this.fileWatch = null;
  }

  private onNotification(method: string, params: unknown): void {
    const { events } = this.options;
    if (method === 'textDocument/publishDiagnostics') {
      // Why throw: the connection reports a notification that fails.
      if (!isPublishDiagnostics(params)) throw new TypeError('publishDiagnostics without params');
      events.diagnostics(params.uri, params.diagnostics);
    } else if (method === '$/progress') {
      requireParams(method, params);
      if (isProgress(params)) this.onProgress(String(params.token), params.value);
    } else if (method === 'window/logMessage') {
      requireParams(method, params);
      if (isLogMessage(params) && (params.type === 1 || params.type === 2)) {
        events.log(params.message);
      }
    }
  }

  private onProgress(token: string, value: ProgressValue | undefined): void {
    const { events } = this.options;
    if (value?.kind === 'begin' || value?.kind === 'report') {
      this.openTokens.add(token);
      events.progress(
        value.percentage === undefined
          ? { phase: 'indexing' }
          : { percent: value.percentage, phase: 'indexing' }
      );
    } else if (value?.kind === 'end') {
      this.openTokens.delete(token);
      if (this.openTokens.size === 0) {
        events.progress({ phase: 'ready' });
      }
    }
  }
}

export { PhpantomServer };
export type { RefreshKind, ServerEvents, PhpantomServerOptions };
