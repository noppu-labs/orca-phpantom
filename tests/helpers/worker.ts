import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, assert } from 'orca/testing';

import { createWorker, type Worker as App } from '../../src/main.ts';
import type { Language } from '../../src/protocol.ts';
import type { Resolution, ResolveOptions } from '../../src/services/binary/resolve.ts';
import type { WorkerHost } from '../../src/services/host.ts';
import type { WorkspaceRow } from '../../src/services/locate/workspaces.ts';
import {
  PhpantomServer,
  type PhpantomServerOptions,
  type ServerEvents,
} from '../../src/services/lsp/server.ts';
import type { StatusBarUpdate } from '../../src/services/status.ts';

const FAKE = fileURLToPath(new URL('../fixtures/fake-server.mjs', import.meta.url));

class RecordingServer extends PhpantomServer {
  public readonly notified: { method: string; params: any }[] = [];

  public override notify(method: string, params: unknown): void {
    this.notified.push({ method, params });
    super.notify(method, params);
  }
}

interface Post {
  event: string;
  payload: any;
  panel: string;
}
interface Started {
  root: string;
  server: RecordingServer;
  events: ServerEvents;
}

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  const pending = cleanups.splice(0);
  pending.reverse();
  // Why go on after a failure: a server the next cleanup would stop keeps the whole run from ending.
  const failures: unknown[] = [];
  for (const cleanup of pending) {
    try {
      await cleanup();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw failures[0];
  }
});

const spawnFake = ((_executable: string, _args: string[], options: object) =>
  spawn(process.execPath, [FAKE], options as never)) as unknown as typeof spawn;

async function setup(
  options: {
    files?: Record<string, string>;
    rows?: (dir: string) => WorkspaceRow[];
    list?: (dir: string, options?: { fresh?: boolean }) => WorkspaceRow[];
    idleMs?: number;
    leaseMs?: number;
    sweepMs?: number;
    now?: () => number;
    resolve?: (options: ResolveOptions) => Promise<Resolution>;
    findGit?: () => Promise<string | null>;
    server?: (options: PhpantomServerOptions) => RecordingServer;
    /** Runs while `editor.open` is still waiting for its answer. */
    whileOpening?: () => Promise<void>;
  } = {}
) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-worker-')));
  mkdirSync(join(dir, 'a'));
  mkdirSync(join(dir, 'b'));
  const docs: Record<string, string> = {};
  for (const [relative, text] of Object.entries(options.files ?? {})) {
    const path = join(dir, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    docs[relative] = path;
  }
  const rows = options.rows?.(dir) ?? [
    { id: 'ws-a', name: 'a', branch: 'main', path: join(dir, 'a'), hostId: 'local' },
    { id: 'ws-b', name: 'b', branch: 'feat', path: join(dir, 'b'), hostId: 'local' },
  ];
  const posts: Post[] = [];
  const statuses: StatusBarUpdate[] = [];
  const opened: { workspaceId: string; path: string }[] = [];
  const logs: string[] = [];
  const host: WorkerHost = {
    listWorkspaces: async (listOptions) => (options.list ? options.list(dir, listOptions) : rows),
    openEditor: async (workspaceId, path) => {
      opened.push({ workspaceId, path });
      await options.whileOpening?.();
    },
    post: (event, payload, postOptions) => {
      posts.push({ event, payload, panel: postOptions.panel });
    },
    status: (update) => {
      statuses.push(update);
    },
    log: (message) => {
      logs.push(message);
    },
    settings: async () => ({ phpantomPath: '', allowDownload: false }),
  };
  const started: Started[] = [];
  /** Servers a test only said had crashed: the worker forgets them, and their process runs on. */
  const crashed = new Set<RecordingServer>();
  const app: App = createWorker(host, {
    resolve:
      options.resolve ??
      (async () => ({ ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' })),
    createServer: (executable, root, events) => {
      const serverOptions: PhpantomServerOptions = {
        executable,
        root,
        events,
        spawnImpl: spawnFake,
        initializeTimeoutMs: 5000,
      };
      const server = options.server
        ? options.server(serverOptions)
        : new RecordingServer(serverOptions);
      started.push({
        root,
        server,
        events: {
          ...events,
          exit: (reason) => {
            crashed.add(server);
            events.exit(reason);
          },
        },
      });
      return server;
    },
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
    ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
    ...(options.sweepMs === undefined ? {} : { sweepMs: options.sweepMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.findGit === undefined ? {} : { findGit: options.findGit }),
  });
  cleanups.push(
    () => rmSync(dir, { recursive: true, force: true }),
    async () => {
      await app.dispose();
      const left = started.filter(({ server }) => server.alive);
      // Why stop them here: a server left running would keep the whole run from ending.
      await Promise.all(left.map(async ({ server }) => server.stop().catch(() => undefined)));
      assert.deepEqual(
        left.filter(({ server }) => !crashed.has(server)).map(({ root }) => root),
        [],
        'dispose left these servers running'
      );
    }
  );

  const worker = {
    request(name: string, input: any, panel = 'panel-1'): Promise<any> {
      switch (name) {
        case 'phpantom.open': {
          return app.documents.open(input, { panel });
        }
        case 'phpantom.change': {
          return app.documents.change(input);
        }
        case 'phpantom.request': {
          return app.requests.request(input, new AbortController().signal);
        }
        case 'phpantom.close': {
          return app.documents.close(input);
        }
        case 'phpantom.navigate': {
          return app.navigation.navigate(input);
        }
        case 'phpantom.peek': {
          return app.navigation.peek(input);
        }
        case 'phpantom.ping': {
          return app.documents.ping(input);
        }
        default: {
          throw new Error(`unknown request ${name}`);
        }
      }
    },
  };
  return { worker, app, docs, dir, rows, posts, statuses, opened, logs, started };
}

type Worker = Awaited<ReturnType<typeof setup>>['worker'];

/** Sends the text in small chunks, checking each one before the last answers pending. */
async function openWhole(
  worker: Worker,
  input: {
    docId: string;
    language: Language;
    workspaceId: string | null;
    text: string;
    resync?: true;
    panel?: string;
  }
): Promise<any> {
  const size = 5;
  const chunks: string[] = [];
  for (let i = 0; i < input.text.length; i += size) {
    chunks.push(input.text.slice(i, i + size));
  }
  if (chunks.length === 0) {
    chunks.push('');
  }
  let answer: any;
  for (let index = 0; index < chunks.length; index++) {
    const last = index === chunks.length - 1;
    answer = await worker.request(
      'phpantom.open',
      {
        docId: input.docId,
        language: input.language,
        workspaceId: input.workspaceId,
        branch: null,
        displayName: null,
        index,
        chunk: chunks[index],
        last,
        ...(input.resync ? { resync: true } : {}),
      },
      input.panel ?? 'panel-1'
    );
    if (!last) {
      assert.deepEqual(answer, { state: 'pending' });
    }
  }
  return answer;
}

/** Opens a PHP file whole, in the workspace `ws-a` unless told otherwise. */
const openPhp = async (
  worker: Worker,
  docId: string,
  text: string,
  options: { workspaceId?: string | null; panel?: string; resync?: true } = {}
): Promise<any> =>
  openWhole(worker, { docId, language: 'php', text, workspaceId: 'ws-a', ...options });

/** Sends one chunk of an open. */
const sendChunk = async (
  worker: Worker,
  docId: string,
  part: { index: number; chunk: string; last: boolean }
): Promise<any> =>
  worker.request('phpantom.open', {
    branch: null,
    displayName: null,
    docId,
    language: 'php',
    workspaceId: 'ws-a',
    ...part,
  });

async function until(condition: () => boolean, ms = 4000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for the condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const diagnosticsFor = (posts: Post[], docId: string) =>
  posts.filter((p) => p.event === 'phpantom.diagnostics' && p.payload.docId === docId);
const at = (line: number, character: number) => ({ line, character });

/** What PHPantom holds now, asked of the server itself: a request through the worker would first send the asker's text. */
async function serverText(started: Started[]): Promise<string> {
  return (await started[0].server.request('fake/text', {})) as string;
}

const insert = (character: number, what: string) => ({
  range: { start: at(0, character), end: at(0, character) },
  text: what,
});
const remove = (from: number, to: number) => ({
  range: { start: at(0, from), end: at(0, to) },
  text: '',
});

/** Two documents attached to one file, as two tabs of the same Orca document. */
async function twoHolders(text = '<?php // ok\n') {
  const harness = await setup({ files: { 'a/A.php': text } });
  const one = await openWhole(harness.worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  const two = await openWhole(harness.worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text,
    panel: 'panel-2',
  });
  assert.equal(one.uri, two.uri);
  assert.equal(harness.started.length, 1);
  const change = (docId: string, version: number, changes: unknown[], length: number) =>
    harness.worker.request('phpantom.change', {
      docId,
      session: one.session,
      version,
      changes,
      length,
    });
  return { ...harness, one, two, change, text: () => serverText(harness.started) };
}

export {
  RecordingServer,
  at,
  diagnosticsFor,
  insert,
  openPhp,
  openWhole,
  remove,
  sendChunk,
  serverText,
  setup,
  sleep,
  spawnFake,
  twoHolders,
  until,
};
export type { Post, Started, Worker };
