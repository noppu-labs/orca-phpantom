import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, assert, test } from 'orca/testing';

import { MAX_OUTLINE_DEPTH } from '../../../src/constants/outline.ts';
import { Router, type RouterHost } from '../../../src/controllers/router.ts';
import type { Language, LspRange } from '../../../src/protocol.ts';
import type { Resolution } from '../../../src/services/binary/resolve.ts';
import { findGit, gitCandidates } from '../../../src/services/git-executable.ts';
import type { WorkspaceRow } from '../../../src/services/locate/workspaces.ts';
import { PhpantomServer, type ServerEvents } from '../../../src/services/lsp/server.ts';
import type { StatusBarUpdate } from '../../../src/services/status.ts';
import { ORCA_MAX_OBJECTS, orcaSize } from '../../../src/utils/size.ts';

const FAKE = fileURLToPath(new URL('../../fixtures/fake-server.mjs', import.meta.url));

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
  for (const cleanup of pending) {
    await cleanup();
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
    resolve?: () => Promise<Resolution>;
    findGit?: () => Promise<string | null>;
  } = {}
) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-router-')));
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
  const host: RouterHost = {
    listWorkspaces: async (listOptions) => (options.list ? options.list(dir, listOptions) : rows),
    openEditor: async (workspaceId, path) => {
      opened.push({ workspaceId, path });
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
  const router = new Router(host, {
    resolve:
      options.resolve ??
      (async () => ({ ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' })),
    createServer: (executable, root, events) => {
      const server = new RecordingServer({
        executable,
        root,
        events,
        spawnImpl: spawnFake,
        initializeTimeoutMs: 5000,
      });
      started.push({ root, server, events });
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
    () => router.dispose()
  );

  const worker = {
    request(name: string, input: any, panel = 'panel-1'): Promise<any> {
      switch (name) {
        case 'phpantom.open': {
          return router.open(input, { panel });
        }
        case 'phpantom.change': {
          return router.change(input);
        }
        case 'phpantom.request': {
          return router.request(input, new AbortController().signal);
        }
        case 'phpantom.close': {
          return router.close(input);
        }
        case 'phpantom.navigate': {
          return router.navigate(input);
        }
        case 'phpantom.peek': {
          return router.peek(input);
        }
        case 'phpantom.ping': {
          return router.ping(input);
        }
        default: {
          throw new Error(`unknown request ${name}`);
        }
      }
    },
  };
  return { worker, router, docs, dir, rows, posts, statuses, opened, logs, started };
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

test('attaches a document and answers hover through the server', async () => {
  const { worker, docs } = await setup({ files: { 'a/app/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.equal(status.state, 'ready');
  assert.equal(status.uri, pathToFileURL(docs['a/app/A.php']).href);
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd1',
      session: status.session,
      method: 'textDocument/hover',
      params: { position: { line: 0, character: 1 } },
    }),
    { result: { contents: { kind: 'markdown', value: 'len=12' } } }
  );
});

test('a gap in versions asks for a resync', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const change = { range: { start: at(0, 0), end: at(0, 0) }, text: 'x' };
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 3,
      changes: [change],
      length: 13,
    }),
    { resync: true }
  );
});

test('a resync open resends the whole text and restarts the versions', async () => {
  const { worker, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const again = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // edited\n',
    resync: true,
  });
  assert.equal(again.state, 'ready');
  assert.equal(again.uri, status.uri);
  assert.equal(started.length, 1);
  const sent = started[0].server.notified.filter((n) => n.method.startsWith('textDocument/'));
  assert.deepEqual(
    sent.map((n) => n.method),
    ['textDocument/didOpen', 'textDocument/didChange']
  );
  assert.deepEqual(sent[1].params.contentChanges, [{ text: '<?php // edited\n' }]);
  const change = { range: { start: at(0, 0), end: at(0, 0) }, text: 'x' };
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 2,
      changes: [change],
      length: 17,
    }),
    { ok: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd1',
      session: status.session,
      method: 'textDocument/hover',
      params: { position: at(0, 0) },
    }),
    { result: { contents: { kind: 'markdown', value: 'len=17' } } }
  );
});

test('re-opening a docId closes the old attachment', async () => {
  const text = '<?php BAD\n';
  const { worker, started, posts } = await setup({ files: { 'a/A.php': text, 'b/A.php': text } });
  const first = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  // Queued for d1 just before the re-attach: it must never be delivered.
  started[0].events.diagnostics(first.uri, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'stale-from-a', severity: 1 },
  ]);
  const second = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-b',
    text,
  });
  assert.equal(first.state, 'ready');
  assert.equal(second.state, 'ready');
  assert.notEqual(first.uri, second.uri);
  assert.equal(started.length, 2);
  const [serverA, serverB] = started;
  assert.ok(
    serverA.server.notified.some(
      (n) => n.method === 'textDocument/didClose' && n.params.textDocument.uri === first.uri
    )
  );
  assert.ok(!serverB.server.notified.some((n) => n.method === 'textDocument/didClose'));
  serverA.events.diagnostics(first.uri, [
    { range: { start: at(0, 6), end: at(0, 9) }, message: 'late-from-a', severity: 1 },
  ]);
  await until(() => diagnosticsFor(posts, 'd1').length > 0);
  await sleep(300);
  const messages = diagnosticsFor(posts, 'd1').flatMap((p) =>
    p.payload.diagnostics.map((d: any) => d.message)
  );
  assert.ok(
    !messages.includes('stale-from-a') && !messages.includes('late-from-a'),
    messages.join(',')
  );
});

test('a re-attach that finds no file drops what the old attachment had queued', async () => {
  const text = '<?php // ok\n';
  const { worker, started, posts } = await setup({ files: { 'a/A.php': text } });
  const first = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  started[0].events.diagnostics(first.uri, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'stale-from-a', severity: 1 },
  ]);
  assert.deepEqual(
    await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // found nowhere\n',
    }),
    { state: 'single-file', reason: 'no-file' }
  );
  await sleep(400);
  assert.deepEqual(diagnosticsFor(posts, 'd1'), []);
});

/** What PHPantom holds now, asked of the server itself: a request through the router would first send the asker's text. */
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

test('two documents on one file share it: one didOpen, no didClose while one remains', async () => {
  const { worker, started, posts, one, two, change, text } = await twoHolders();
  const { server } = started[0];
  const sent = () => server.notified.filter((n) => n.method.startsWith('textDocument/'));
  // The second holder brings the same text, so PHPantom is told nothing new.
  assert.deepEqual(
    sent().map((n) => n.method),
    ['textDocument/didOpen']
  );

  // Synced tabs: both send the same edit; PHPantom applies it once.
  assert.deepEqual(await change('d1', 2, [insert(5, 'X')], 13), { ok: true });
  assert.deepEqual(await change('d2', 2, [insert(5, 'X')], 13), { ok: true });
  assert.equal(await text(), '<?phpX // ok\n');
  const versions = sent().map((n) => n.params.textDocument.version);
  const ascending = [...versions];
  ascending.sort((a, b) => a - b);
  assert.deepEqual(versions, ascending);

  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  assert.ok(!server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(await text(), '<?phpX // ok\n');

  assert.deepEqual(await change('d2', 3, [insert(0, 'BAD ')], 17), { ok: true });
  await until(() => diagnosticsFor(posts, 'd2').some((p) => p.payload.diagnostics.length === 1));
  assert.equal(diagnosticsFor(posts, 'd2').at(-1)!.panel, 'panel-2');
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd2',
      session: two.session,
      method: 'textDocument/hover',
      params: { position: at(0, 0) },
    }),
    { result: { contents: { kind: 'markdown', value: 'len=17' } } }
  );
  assert.equal(await text(), 'BAD <?phpX // ok\n');
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd2' }), { ok: true });
  assert.equal(server.notified.filter((n) => n.method === 'textDocument/didClose').length, 1);
  assert.equal(one.uri, two.uri);
});

test('shared file (a): the same edit from both tabs is applied once', async () => {
  const { change, text } = await twoHolders();
  await change('d1', 2, [insert(5, 'X')], 13);
  await change('d2', 2, [insert(5, 'X')], 13);
  assert.equal(await text(), '<?phpX // ok\n');
});

test('shared file (b): tabs that drift apart leave PHPantom on the last sender', async () => {
  const { change, text } = await twoHolders();
  await change('d1', 2, [insert(5, 'X')], 13);
  await change('d2', 2, [insert(5, 'X')], 13);
  // `d2`: '<?phpX // ok\n' minus 6 characters.
  assert.deepEqual(await change('d2', 3, [remove(5, 11)], 7), { ok: true });
  assert.equal(await text(), '<?phpk\n');
  // `d1` never saw that delete; its own edit must not land on d2's text.
  assert.deepEqual(await change('d1', 3, [insert(0, 'Y')], 14), { ok: true });
  assert.equal(await text(), 'Y<?phpX // ok\n');
  assert.deepEqual(await change('d2', 4, [insert(0, 'Z')], 8), { ok: true });
  assert.equal(await text(), 'Z<?phpk\n');
});

test('shared file (c): a tab joining with the saved text does not strand the edited one', async () => {
  const saved = '<?php // ok\n';
  const harness = await setup({ files: { 'a/A.php': saved } });
  const one = await openWhole(harness.worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
  });
  const change = (docId: string, version: number, changes: unknown[], length: number) =>
    harness.worker.request('phpantom.change', {
      docId,
      session: one.session,
      version,
      changes,
      length,
    });
  await change('d1', 2, [insert(5, 'abcd')], 16);
  assert.equal(await serverText(harness.started), '<?phpabcd // ok\n');
  const two = await openWhole(harness.worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
    panel: 'panel-2',
  });
  assert.equal(two.uri, one.uri);
  assert.equal(await serverText(harness.started), saved);
  assert.deepEqual(await change('d1', 3, [insert(0, 'Q')], 17), { ok: true });
  assert.equal(await serverText(harness.started), 'Q<?phpabcd // ok\n');
});

test('a focused workspace missing from the cached list is looked up again', async () => {
  const text = '<?php // same in both\n';
  const fresh: boolean[] = [];
  const { worker, docs } = await setup({
    files: { 'a/A.php': text, 'b/A.php': text },
    list: (dir, options) => {
      fresh.push(options?.fresh === true);
      const a = { id: 'ws-a', name: 'a', branch: 'main', path: join(dir, 'a'), hostId: 'local' };
      const b = { id: 'ws-new', name: 'b', branch: 'feat', path: join(dir, 'b'), hostId: 'local' };
      return options?.fresh === true ? [a, b] : [a];
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-new',
    text,
  });
  assert.equal(status.state, 'ready');
  assert.equal(status.uri, pathToFileURL(docs['b/A.php']).href);
  assert.deepEqual(fresh, [false, true]);
});

test('a length mismatch asks for a resync', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const change = { range: { start: at(0, 0), end: at(0, 0) }, text: 'x' };
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 2,
      changes: [change],
      length: 14,
    }),
    { resync: true }
  );
});

test('posts diagnostics only for attached documents', async () => {
  const { worker, posts, started } = await setup({ files: { 'a/A.php': '<?php BAD\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php BAD\n',
  });
  await until(() => diagnosticsFor(posts, 'd1').length === 1);
  const post = diagnosticsFor(posts, 'd1')[0];
  assert.equal(post.panel, 'panel-1');
  assert.equal(post.payload.diagnostics.length, 1);
  assert.equal(post.payload.truncated, 0);
  const other = pathToFileURL(join(dirname(fileURLToPath(status.uri)), 'Other.php')).href;
  started[0].events.diagnostics(other, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'elsewhere', severity: 1 },
  ]);
  await sleep(300);
  assert.equal(posts.filter((p) => p.event === 'phpantom.diagnostics').length, 1);
});

test('a document joining an open file gets the diagnostics PHPantom already published', async () => {
  // Why: the same text sends PHPantom nothing, so it publishes nothing new for the second tab.
  const { worker, posts } = await setup({ files: { 'a/A.php': '<?php BAD\n' } });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php BAD\n',
  });
  await until(() => diagnosticsFor(posts, 'd1').length === 1);
  await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php BAD\n',
    panel: 'panel-2',
  });
  await until(() => diagnosticsFor(posts, 'd2').length === 1);
  const post = diagnosticsFor(posts, 'd2')[0];
  assert.equal(post.panel, 'panel-2');
  assert.deepEqual(post.payload.diagnostics, diagnosticsFor(posts, 'd1')[0].payload.diagnostics);
});

test('answers detached after a server crash', async () => {
  const { worker, posts } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const change = { range: { start: at(0, 0), end: at(0, 0) }, text: 'CRASH' };
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 2,
      changes: [change],
      length: 17,
    }),
    { ok: true }
  );
  await until(() =>
    posts.some(
      (p) =>
        p.event === 'phpantom.status' && p.payload.docId === 'd1' && p.payload.state === 'error'
    )
  );
  const post = posts.find((p) => p.event === 'phpantom.status')!;
  assert.equal(post.panel, 'panel-1');
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd1',
      session: status.session,
      method: 'textDocument/hover',
      params: { position: at(0, 0) },
    }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 3,
      changes: [],
      length: 17,
    }),
    { detached: true }
  );
});

test('a crashed root restarts on the next open, at most 3 times in 5 minutes', async () => {
  const text = '<?php // ok\n';
  const { worker, posts, started } = await setup({ files: { 'a/A.php': text } });
  const crash = { range: { start: at(0, 0), end: at(0, 0) }, text: 'CRASH' };
  for (let round = 0; round < 4; round++) {
    const status = await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text,
    });
    assert.equal(status.state, 'ready', `round ${round}`);
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 2,
      changes: [crash],
      length: 17,
    });
    await until(() => posts.filter((p) => p.event === 'phpantom.status').length === round + 1);
  }
  assert.equal(started.length, 4);
  const after = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  assert.equal(after.state, 'error');
  assert.equal(started.length, 4);
});

test('a new worker session makes old documents detached', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.notEqual(status.session, 'an-older-session');
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd1',
      session: 'an-older-session',
      method: 'textDocument/hover',
      params: {},
    }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'unknown',
      session: status.session,
      method: 'textDocument/hover',
      params: {},
    }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: 'an-older-session',
      uri: status.uri,
      range: { start: at(0, 0), end: at(0, 0) },
    }),
    { opened: false, reason: 'failed' }
  );
  const peek = await worker.request('phpantom.peek', {
    docId: 'd1',
    session: 'an-older-session',
    uris: [status.uri],
  });
  assert.deepEqual(peek.files, []);
});

test('a remote focused workspace is never attached', async () => {
  const { worker, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    rows: (dir) => [
      { id: 'ws-r', name: 'box', branch: 'main', path: '/srv/app', hostId: 'ssh:box' },
      { id: 'ws-a', name: 'a', branch: 'main', path: join(dir, 'a'), hostId: 'local' },
    ],
  });
  assert.deepEqual(
    await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-r',
      text: '<?php // ok\n',
    }),
    { state: 'remote', host: 'ssh:box' }
  );
  assert.equal(started.length, 0);
});

test('a file found nowhere is single-file', async () => {
  const { worker, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  assert.deepEqual(
    await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // nowhere at all\n',
    }),
    { state: 'single-file', reason: 'no-file' }
  );
  assert.equal(started.length, 0);
});

test('navigate stores a reveal that the next open of that file picks up', async () => {
  const yText = '<?php\nclass Y {}\n';
  const { worker, docs, opened, posts, started } = await setup({
    files: {
      'a/composer.json': '{}',
      'a/app/A.php': '<?php // ok\n',
      'a/vendor/x/Y.php': yText,
      'a/vendor/x/composer.json': '{}',
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const range: LspRange = { start: at(1, 6), end: at(1, 7) };
  const target = pathToFileURL(docs['a/vendor/x/Y.php']).href;
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: target,
      range,
    }),
    { opened: true }
  );
  assert.deepEqual(opened, [{ workspaceId: 'ws-a', path: 'vendor/x/Y.php' }]);
  const second = await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
    panel: 'panel-2',
  });
  assert.equal(second.state, 'ready');
  assert.equal(second.uri, target);
  assert.deepEqual(second.reveal, range);
  // The vendor package has its own composer.json, but it belongs to the project's server.
  assert.equal(started.length, 1);

  // Already open in another tab: that tab is told, and editor.open still focuses it.
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: target,
      range,
    }),
    { opened: true }
  );
  await until(() => posts.some((p) => p.event === 'phpantom.reveal'));
  assert.deepEqual(
    posts.find((p) => p.event === 'phpantom.reveal'),
    { event: 'phpantom.reveal', payload: { docId: 'd2', range }, panel: 'panel-2' }
  );
  assert.equal(opened.length, 2);

  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: 'https://example.com/x.php',
      range,
    }),
    { opened: false, reason: 'not-a-file' }
  );
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: 'file:///nowhere/x.php',
      range,
    }),
    { opened: false, reason: 'outside-workspace' }
  );
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: pathToFileURL(join(dirname(docs['a/app/A.php']), 'Missing.php')).href,
      range,
    }),
    { opened: false, reason: 'failed' }
  );
});

test('peek reads files in order and counts the rest', async () => {
  const files: Record<string, string> = { 'a/A.php': '<?php // ok\n' };
  for (let i = 0; i < 30; i++) {
    files[`a/p/F${i}.php`] = `<?php // ${i}\n`;
  }
  const { worker, docs } = await setup({ files });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const uris = Array.from({ length: 30 }, (_, i) => pathToFileURL(docs[`a/p/F${i}.php`]).href);
  const peek = await worker.request('phpantom.peek', {
    docId: 'd1',
    session: status.session,
    uris,
  });
  assert.equal(peek.files.length, 25);
  assert.equal(peek.omitted, 5);
  assert.deepEqual(peek.files[3], { uri: uris[3], text: '<?php // 3\n' });
});

test('peek reads only regular files, and passes over one that does not fit', async () => {
  const { worker, docs } = await setup({
    files: {
      'a/A.php': '<?php // ok\n',
      'a/B.php': '<?php // b\n',
      'a/Big.php': 'x'.repeat(700 * 1024),
      // Fits as a file, and not in the answer, where each quote takes two bytes.
      'a/Quotes.php': '"'.repeat(400 * 1024),
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const folder = dirname(docs['a/A.php']);
  const uris = [pathToFileURL(folder).href];
  // Why a FIFO: reading one waits for a writer forever, so an unchecked read would hang this request.
  if (process.platform !== 'win32') {
    execFileSync('mkfifo', [join(folder, 'pipe.php')]);
    uris.push(pathToFileURL(join(folder, 'pipe.php')).href);
  }
  uris.push(
    pathToFileURL(docs['a/Big.php']).href,
    pathToFileURL(docs['a/Quotes.php']).href,
    pathToFileURL(docs['a/B.php']).href
  );
  const peek = await worker.request('phpantom.peek', {
    docId: 'd1',
    session: status.session,
    uris,
  });
  assert.deepEqual(peek.files, [
    { uri: pathToFileURL(docs['a/B.php']).href, text: '<?php // b\n' },
  ]);
  assert.equal(peek.omitted, uris.length - 1);
});

test('truncates an oversized completion list', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/completion',
    params: { position: at(0, 5) },
  });
  assert.ok(Buffer.byteLength(JSON.stringify(answer)) < 1024 * 1024);
  assert.ok(orcaSize(answer).bytes <= 1024 * 1024);
  assert.equal(answer.result.isIncomplete, true);
  assert.ok(answer.result.items.length > 1000 && answer.result.items.length < 5000);
  assert.equal(answer.result.items[0].label, 'item0');
});

test('cuts an oversized list of locations to what Orca accepts, and says how many were cut', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/references',
    params: { position: at(0, 5), context: { includeDeclaration: true } },
  });
  // Only 570 KB as JSON, but 24,000 objects: Orca would refuse it whole.
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.ok(answer.result.length > 1000 && answer.result.length < 6000);
  assert.equal(answer.truncated, 6000 - answer.result.length);
  assert.equal(answer.result[0].uri, 'file:///w/F0.php');
});

/** A worker with one PHP document open, and a way to send the fake server a request for it. */
async function oneOpenDocument(): Promise<(method: string, params?: object) => Promise<any>> {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  return async (method, params = {}) =>
    worker.request('phpantom.request', { docId: 'd1', session: status.session, method, params });
}

test('cuts an outline nested deeper than MAX_OUTLINE_DEPTH even when it is small', async () => {
  const request = await oneOpenDocument();
  const ask = async (chain: number) => request('textDocument/documentSymbol', { chain });
  // The chain has one symbol per level, so its depth is how many times `children` can be followed.
  const levels = (list: unknown): number => {
    let depth = 0;
    let level = list;
    while (Array.isArray(level) && level.length > 0) {
      depth += 1;
      const [first]: unknown[] = level;
      level =
        typeof first === 'object' && first !== null && 'children' in first ? first.children : [];
    }
    return depth;
  };
  const deep = await ask(MAX_OUTLINE_DEPTH + 8);
  assert.equal(levels(deep.result), MAX_OUTLINE_DEPTH);
  assert.equal(deep.truncated, 8);
  const shallow = await ask(MAX_OUTLINE_DEPTH);
  assert.equal(levels(shallow.result), MAX_OUTLINE_DEPTH);
  assert.equal(shallow.truncated, undefined);
});

test('cuts an outline that is one class with thousands of methods inside the class, keeping the class', async () => {
  const request = await oneOpenDocument();
  const answer = await request('textDocument/documentSymbol');
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.equal(answer.result.length, 1);
  assert.equal(answer.result[0].name, 'Big');
  const methods = answer.result[0].children;
  assert.ok(methods.length > 500 && methods.length < 6000);
  assert.equal(methods[0].name, 'm0');
  assert.equal(answer.truncated, 6000 - methods.length);
});

test('cuts an oversized list of code lenses to the leading ones Orca accepts', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/codeLens',
    params: {},
  });
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.ok(answer.result.length > 100 && answer.result.length < 2000);
  assert.equal(answer.truncated, 2000 - answer.result.length);
  assert.equal(answer.result[0].command.title, 'lens0');
});

test('cuts the places of a resolved code lens to what Orca accepts, keeps its title, and says how many were cut', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const lens = {
    range: { start: at(0, 0), end: at(0, 0) },
    data: { kind: 'phpReferences' },
  };
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'codeLens/resolve',
    params: lens,
  });
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  const [origin, position, places] = answer.result.command.arguments;
  assert.equal(answer.result.command.title, '6000 references');
  assert.deepEqual(answer.result.data, lens.data);
  assert.match(origin, /A\.php$/u);
  assert.deepEqual(position, at(1, 2));
  assert.ok(places.length > 1000 && places.length < 6000);
  assert.equal(answer.truncated, 6000 - places.length);
  assert.equal(places[0].uri, 'file:///w/F0.php');
});

test('cuts oversized semantic tokens at a whole token, keeping the leading colouring', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/semanticTokens/full',
    params: {},
  });
  assert.ok(!('error' in answer));
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.equal(answer.result.resultId, 'r1');
  const { length } = answer.result.data;
  assert.ok(length > 50_000 && length < 200_000);
  assert.equal(length % 5, 0);
  assert.deepEqual(answer.result.data.slice(0, 7), [0, 1, 2, 3, 4, 0, 1]);
});

test('an oversized edit is refused, never cut', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/formatting',
    params: { options: { tabSize: 4, insertSpaces: true } },
  });
  assert.deepEqual(answer, { error: 'too_large' });
});

test('stops an idle server after the idle time', async () => {
  const { worker, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' }, idleMs: 50 });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.equal(started[0].server.alive, true);
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  assert.ok(started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
  await until(() => !started[0].server.alive);
});

test('reports the status bar at most once a second, ending on the latest state', async () => {
  const { worker, statuses } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await sleep(1200);
  assert.ok(statuses.length > 0 && statuses.length <= 3, `saw ${statuses.length} updates`);
  assert.equal(statuses.at(-1)?.icon, 'check');
  assert.match(statuses.at(-1)!.tooltip, /1\.1\.0/u);
});

test('a resolver failure answers error and shows it in the status bar', async () => {
  const { worker, started, statuses } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: 'no phpantom_lsp here' }),
  });
  assert.deepEqual(
    await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // ok\n',
    }),
    { state: 'error', message: 'no phpantom_lsp here' }
  );
  assert.equal(started.length, 0);
  await until(() => statuses.at(-1)?.icon === 'error', 2500);
  assert.match(statuses.at(-1)!.tooltip, /no phpantom_lsp here/u);
});

test('documents of one composer root share one server, and Blade and Twig open as blade and twig', async () => {
  const { worker, started } = await setup({
    files: {
      'a/A.php': '<?php // a\n',
      'a/B.php': '<?php // b\n',
      'a/v.blade.php': '<p>{{ $x }}</p>\n',
      'a/templates/card.html.twig': '<p>{{ sender }}</p>\n',
    },
  });
  const [one, two, three, four] = await Promise.all([
    openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text: '<?php // a\n' }),
    openWhole(worker, { docId: 'd2', language: 'php', workspaceId: 'ws-a', text: '<?php // b\n' }),
    openWhole(worker, {
      docId: 'd3',
      language: 'blade',
      workspaceId: 'ws-a',
      text: '<p>{{ $x }}</p>\n',
    }),
    openWhole(worker, {
      docId: 'd4',
      language: 'twig',
      workspaceId: 'ws-a',
      text: '<p>{{ sender }}</p>\n',
    }),
  ]);
  assert.deepEqual(
    [one.state, two.state, three.state, four.state],
    ['ready', 'ready', 'ready', 'ready']
  );
  assert.equal(started.length, 1);
  const opens = started[0].server.notified
    .filter((n) => n.method === 'textDocument/didOpen')
    .map((n) => [n.params.textDocument.uri, n.params.textDocument.languageId]);
  const expected = [
    [one.uri, 'php'],
    [two.uri, 'php'],
    [three.uri, 'blade'],
    [four.uri, 'twig'],
  ];
  // The default sort's order: each pair compared as its string, by UTF-16 code units.
  const byText = (left: string[], right: string[]): number => {
    const leftText = String(left);
    const rightText = String(right);
    if (leftText === rightText) return 0;
    return leftText < rightText ? -1 : 1;
  };
  opens.sort(byText);
  expected.sort(byText);
  assert.deepEqual(opens, expected);
});

test('restartAll tells open documents and detaches them', async () => {
  const { worker, router, posts, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.match(await router.restartAll(), /stopped 1 server/u);
  assert.equal(started[0].server.alive, false);
  await until(() =>
    posts.some((p) => p.event === 'phpantom.status' && p.payload.state === 'restarting')
  );
  assert.deepEqual(posts.find((p) => p.event === 'phpantom.status')?.payload, {
    docId: 'd1',
    state: 'restarting',
  });
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd1',
      session: status.session,
      method: 'textDocument/hover',
      params: {},
    }),
    { detached: true }
  );
  assert.equal(
    (
      await openWhole(worker, {
        docId: 'd1',
        language: 'php',
        workspaceId: 'ws-a',
        text: '<?php // ok\n',
      })
    ).state,
    'ready'
  );
  assert.equal(started.length, 2);
});

test('a document that stops pinging is released after the lease', async () => {
  const { worker, started, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 20,
    idleMs: 50,
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { ok: true }
  );
  const { server } = started[0];
  await until(() => server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(
    server.notified.find((n) => n.method === 'textDocument/didClose')!.params.textDocument.uri,
    status.uri
  );
  // It was the server's only document, so the server goes idle and stops.
  await until(() => !server.alive);
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { detached: true }
  );
  assert.ok(
    logs.some((line) => line.includes('Released')),
    logs.join('\n')
  );
});

test('a document that keeps pinging is kept', async () => {
  // Why a driven clock: real sleeps against a 150 ms lease failed whenever the machine stalled a ping for longer.
  let clock = 1_000_000;
  const { worker, router, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  for (let i = 0; i < 15; i++) {
    clock += 100;
    await router.sweep();
    assert.deepEqual(
      await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
      { ok: true }
    );
  }
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(started[0].server.alive, true);
});

test('changes and requests renew the lease as pings do', async () => {
  // Why a driven clock: see 'a document that keeps pinging is kept'.
  let clock = 1_000_000;
  const { worker, router, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  let length = 12;
  for (let version = 2; version < 10; version++) {
    clock += 100;
    await router.sweep();
    length += 1;
    assert.deepEqual(
      await worker.request('phpantom.change', {
        docId: 'd1',
        session: status.session,
        version,
        changes: [insert(0, 'x')],
        length,
      }),
      { ok: true }
    );
    clock += 100;
    await router.sweep();
    assert.deepEqual(
      await worker.request('phpantom.request', {
        docId: 'd1',
        session: status.session,
        method: 'textDocument/hover',
        params: { position: at(0, 0) },
      }),
      { result: { contents: { kind: 'markdown', value: `len=${length}` } } }
    );
  }
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
});

test('two holders on one file: the one that expires leaves the file open for the other', async () => {
  const text = '<?php // ok\n';
  const { worker, router, started } = await setup({
    files: { 'a/A.php': text },
    leaseMs: 150,
    sweepMs: 20,
  });
  const one = await openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text });
  const two = await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text,
    panel: 'panel-2',
  });
  assert.equal(one.uri, two.uri);
  assert.match(router.describe(), /2 open document\(s\)/u);
  // `d2` edits, so PHPantom holds d2's text when d1 leaves.
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd2',
      session: two.session,
      version: 2,
      changes: [insert(0, 'Z')],
      length: 13,
    }),
    { ok: true }
  );
  // Only d2 renews its lease.
  const deadline = Date.now() + 4000;
  while (!router.describe().includes('1 open document(s)')) {
    assert.ok(Date.now() < deadline, 'd1 was never released');
    await sleep(30);
    assert.deepEqual(await worker.request('phpantom.ping', { docId: 'd2', session: two.session }), {
      ok: true,
    });
  }
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'd1', session: one.session }), {
    detached: true,
  });
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(await serverText(started), 'Z<?php // ok\n');
  assert.equal(started[0].server.alive, true);
});

test('a ping under a stale session or for an unknown document answers detached', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: 'an-older-session' }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'unknown', session: status.session }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { ok: true }
  );
});

test("a request first gives PHPantom the asking document's text", async () => {
  const { worker, one, change, text } = await twoHolders();
  // `d2` edits last, so PHPantom holds d2's text; d1 still has the saved one.
  assert.deepEqual(await change('d2', 2, [insert(0, 'Z')], 13), { ok: true });
  assert.equal(await text(), 'Z<?php // ok\n');
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd1',
      session: one.session,
      method: 'textDocument/hover',
      params: { position: at(0, 0) },
    }),
    { result: { contents: { kind: 'markdown', value: 'len=12' } } }
  );
  assert.equal(await text(), '<?php // ok\n');
});

test('a request from a document waiting for its resync is refused, not answered against other text', async () => {
  const { worker, one, change, text } = await twoHolders();
  assert.deepEqual(await change('d2', 2, [insert(0, 'Z')], 13), { ok: true });
  // A wrong length: d1's copy is no longer the editor's text.
  assert.deepEqual(await change('d1', 2, [insert(0, 'Y')], 99), { resync: true });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: one.session,
    method: 'textDocument/hover',
    params: { position: at(0, 0) },
  });
  assert.ok('error' in answer, JSON.stringify(answer));
  assert.equal(await text(), 'Z<?php // ok\n');
});

test("three holders: the first expiring hands PHPantom the most recently seen text, not a dead frame's", async () => {
  // Orca mounts a new frame (docId) on each tab show; the old ones go quiet and hold the file until their lease ends.
  let clock = 1_000_000;
  // Lines enough for a frame with unsaved edits to be placed by likeness.
  const saved = '<?php\nclass A {\n  function f() {}\n}\n';
  const { worker, router, started } = await setup({
    files: { 'a/A.php': saved, 'a/composer.json': '{}' },
    leaseMs: 60_000,
    sweepMs: 1e9,
    now: () => clock,
  });
  const f1 = await openWhole(worker, {
    docId: 'f1',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
  });
  clock += 10_000;
  await openWhole(worker, {
    docId: 'f2',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
    panel: 'panel-2',
  });
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f2',
      session: f1.session,
      version: 2,
      changes: [insert(0, 'X')],
      length: saved.length + 1,
    }),
    { ok: true }
  );
  clock += 20_000;
  await openWhole(worker, {
    docId: 'f3',
    language: 'php',
    workspaceId: 'ws-a',
    text: `X${saved}`,
    panel: 'panel-3',
  });
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f3',
      session: f1.session,
      version: 2,
      changes: [insert(0, 'Y')],
      length: saved.length + 2,
    }),
    { ok: true }
  );
  assert.equal(await serverText(started), `YX${saved}`);
  // `f1` last seen 61 s ago, f2 51 s, f3 31 s: only f1 is past its lease.
  clock += 31_000;
  await router.sweep();
  assert.match(router.describe(), /2 open document\(s\)/u);
  assert.equal(await serverText(started), `YX${saved}`);
});

test('a departing holder skips a holder waiting for its resync', async () => {
  let clock = 1_000_000;
  // Lines enough for a frame with unsaved edits to be placed by likeness.
  const saved = '<?php\nclass A {\n  function f() {}\n}\n';
  const { worker, router, started } = await setup({
    files: { 'a/A.php': saved, 'a/composer.json': '{}' },
    leaseMs: 60_000,
    sweepMs: 1e9,
    now: () => clock,
  });
  const f1 = await openWhole(worker, {
    docId: 'f1',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
  });
  clock += 10_000;
  await openWhole(worker, {
    docId: 'f2',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
    panel: 'panel-2',
  });
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f2',
      session: f1.session,
      version: 2,
      changes: [insert(0, 'X')],
      length: saved.length + 1,
    }),
    { ok: true }
  );
  clock += 20_000;
  await openWhole(worker, {
    docId: 'f3',
    language: 'php',
    workspaceId: 'ws-a',
    text: `X${saved}`,
    panel: 'panel-3',
  });
  // `f3`'s copy breaks (a wrong length) just before f1 leaves: its mirror is not the editor's text.
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f3',
      session: f1.session,
      version: 2,
      changes: [insert(0, 'Y')],
      length: 99,
    }),
    { resync: true }
  );
  clock += 31_000;
  await router.sweep();
  assert.match(router.describe(), /2 open document\(s\)/u);
  assert.equal(await serverText(started), `X${saved}`);
});

test('a vendor file opened by navigation is found again after its document was released', async () => {
  const yText = '<?php\nclass Y {}\n';
  const { worker, docs } = await setup({
    files: { 'a/composer.json': '{}', 'a/app/A.php': '<?php // ok\n', 'a/vendor/x/Y.php': yText },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const target = pathToFileURL(docs['a/vendor/x/Y.php']).href;
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: target,
      range: { start: at(1, 6), end: at(1, 7) },
    }),
    { opened: true }
  );
  assert.equal(
    (
      await openWhole(worker, {
        docId: 'd2',
        language: 'php',
        workspaceId: 'ws-a',
        text: yText,
        panel: 'panel-2',
      })
    ).uri,
    target
  );
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd2' }), { ok: true });
  // The tab is shown again: a new frame, no pending reveal, and the walk skips vendor.
  const again = await openWhole(worker, {
    docId: 'd3',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
    panel: 'panel-3',
  });
  assert.equal(again.state, 'ready');
  assert.equal(again.uri, target);
});

test('a failed binary lookup is kept for two minutes, and forgotten when the settings change', async () => {
  let clock = 1_000_000;
  let lookups = 0;
  const { worker, router } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    now: () => clock,
    resolve: async () => {
      lookups += 1;
      return { ok: false, message: 'the download failed' };
    },
  });
  const open = () =>
    openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text: '<?php // ok\n' });
  assert.deepEqual(await open(), { state: 'error', message: 'the download failed' });
  // Tabs retry on showing and on typing: none of that downloads again.
  assert.deepEqual(await open(), { state: 'error', message: 'the download failed' });
  clock += 119_000;
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 1);
  clock += 2000;
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 2);
  router.forgetBinary();
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 3);
  await router.restartAll();
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 4);
});

test('a sweep that fires late (the computer slept) releases nothing; the next one on time does', async () => {
  let clock = 1_000_000;
  const { worker, router } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'a/B.php': '<?php // b\n' },
    leaseMs: 180_000,
    sweepMs: 60_000,
    now: () => clock,
  });
  const a = await openWhole(worker, {
    docId: 'da',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // a\n',
  });
  await openWhole(worker, {
    docId: 'db',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // b\n',
    panel: 'panel-2',
  });
  clock += 60_000;
  await router.sweep();
  // An hour asleep: no editor could ping meanwhile, so the lease says nothing about them.
  clock += 3_600_000;
  await router.sweep();
  assert.match(router.describe(), /2 open document\(s\)/u);
  // Awake again: da's editor pings, db's never does.
  clock += 10_000;
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'da', session: a.session }), {
    ok: true,
  });
  clock += 50_000;
  await router.sweep();
  assert.match(router.describe(), /1 open document\(s\)/u);
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'da', session: a.session }), {
    ok: true,
  });
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'db', session: a.session }), {
    detached: true,
  });
});

// Truthiness the condition rewrite keeps.
test('the status command names a resolver failure, and an empty failure message is no error', async () => {
  const failing = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: 'no phpantom_lsp here' }),
  });
  await openWhole(failing.worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.equal(failing.router.describe(), 'PHPantom error: no phpantom_lsp here');

  const silent = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: '' }),
  });
  assert.deepEqual(
    await openWhole(silent.worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // ok\n',
    }),
    { state: 'error', message: '' }
  );
  assert.equal(silent.router.describe(), 'PHPantom: no PHP files open.');
  await sleep(1100);
  assert.notEqual(silent.statuses.at(-1)?.icon, 'error');
  silent.router.forgetBinary();
  assert.equal(silent.router.describe(), 'PHPantom: no PHP files open.');
});

test('the status command shows a progress message only when there is one', async () => {
  const { worker, router, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  started[0].events.progress({ phase: 'indexing', percent: 40, message: '' });
  assert.match(router.describe(), /: indexing 40%, 1 open document\(s\)/u);
  started[0].events.progress({ phase: 'indexing', percent: 40 });
  assert.match(router.describe(), /: indexing 40%, 1 open document\(s\)/u);
  started[0].events.progress({ phase: 'indexing', percent: 40, message: 'files' });
  assert.match(router.describe(), /: indexing 40% \(files\), 1 open document\(s\)/u);
});

test('navigate to a missing file or to a folder fails', async () => {
  const { worker, dir } = await setup({ files: { 'a/A.php': '<?php // ok\n', 'a/sub/x.txt': '' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const range: LspRange = { start: at(0, 0), end: at(0, 0) };
  for (const target of [join(dir, 'a', 'Missing.php'), join(dir, 'a', 'sub')]) {
    assert.deepEqual(
      await worker.request('phpantom.navigate', {
        docId: 'd1',
        session: status.session,
        uri: pathToFileURL(target).href,
        range,
      }),
      { opened: false, reason: 'failed' }
    );
  }
});

test('a resync open of a document the router does not know attaches it in full', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'unknown',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
    resync: true,
  });
  assert.equal(status.state, 'ready');
});

test('a departing holder sends nothing when every other holder waits for its resync', async () => {
  const text = '<?php // ok\n';
  const { worker, started } = await setup({ files: { 'a/A.php': text } });
  const first = await openWhole(worker, {
    docId: 'f1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  await openWhole(worker, {
    docId: 'f2',
    language: 'php',
    workspaceId: 'ws-a',
    text,
    panel: 'panel-2',
  });
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f2',
      session: first.session,
      version: 2,
      changes: [insert(0, 'Y')],
      length: 99,
    }),
    { resync: true }
  );
  const changes = () =>
    started[0].server.notified.filter((n) => n.method === 'textDocument/didChange').length;
  const before = changes();
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'f1' }), { ok: true });
  assert.equal(changes(), before);
});

test('with no workspace id, the branch and name together pick the focused copy', async () => {
  const text = '<?php // same in both\n';
  const { worker, docs } = await setup({ files: { 'a/A.php': text, 'b/A.php': text } });
  const open = (docId: string, branch: string | null, displayName: string | null) =>
    worker.request('phpantom.open', {
      docId,
      language: 'php',
      workspaceId: null,
      branch,
      displayName,
      index: 0,
      chunk: text,
      last: true,
    });
  const status = await open('d1', 'feat', 'b');
  assert.equal(status.state, 'ready');
  assert.equal(status.uri, pathToFileURL(docs['b/A.php']).href);
  // A branch without a name is no context: both copies sit in one tier.
  assert.deepEqual(await open('d2', 'feat', null), { reason: 'ambiguous', state: 'single-file' });
  assert.deepEqual(await open('d3', null, null), { reason: 'ambiguous', state: 'single-file' });
});

test('gitBaseline logs once and answers null when Git is missing', async () => {
  let probes = 0;
  const { worker, router, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const ask = () => router.gitBaseline({ docId: 'd1', session: status.session, previous: null });
  assert.equal(await ask(), null);
  assert.equal(await ask(), null);
  assert.equal(probes, 1);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 1);
});

test('gitBlame answers detached for a stale session or an unknown document', async () => {
  const { worker, router } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => null,
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(await router.gitBlame({ docId: 'd1', session: 'old', previous: null }), {
    detached: true,
  });
  assert.deepEqual(
    await router.gitBlame({ docId: 'nope', session: status.session, previous: null }),
    { detached: true }
  );
});

// The fake Gits' answer to ls-tree: a regular blob at the asked name.
const LS_TREE = `printf '100644 blob ${'b'.repeat(40)}\\tA.php\\0'`;

test('a blame Git cannot finish rejects the gitBlame request', async () => {
  if (process.platform === 'win32') return;
  // A Git whose blame is killed, as a timeout or the output cap would kill it.
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  const git = join(bin, 'git');
  writeFileSync(
    git,
    `#!/bin/sh\ncase "$*" in\n  *' rev-parse '*) echo ${'a'.repeat(40)} ;;\n  *' ls-tree '*) ${LS_TREE} ;;\n  *' config '*) exit 1 ;;\n  *) kill -9 $$ ;;\nesac\n`,
    { mode: 0o755 }
  );
  try {
    const { worker, router } = await setup({
      files: { 'a/A.php': '<?php // ok\n' },
      findGit: async () => git,
    });
    const status = await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // ok\n',
    });
    await assert.rejects(router.gitBlame({ docId: 'd1', session: status.session, previous: null }));
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

// A Git that knows one commit, no config keys, and blames every line as not committed.
const blamingGit = (bin: string): string => {
  const git = join(bin, 'git');
  writeFileSync(
    git,
    `#!/bin/sh\ncase "$*" in\n  *' rev-parse '*) echo ${'a'.repeat(40)} ;;\n  *' ls-tree '*) ${LS_TREE} ;;\n  *' config '*) exit 1 ;;\n  *' blame '*) cat > /dev/null ;;\n  *) exit 2 ;;\nesac\n`,
    { mode: 0o755 }
  );
  return git;
};

test('after a resync, edits that bring the version back to the stored one still get a full blame', async () => {
  if (process.platform === 'win32') return;
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  try {
    const git = blamingGit(bin);
    const { worker, router } = await setup({
      files: { 'a/A.php': '<?php // ok\n' },
      findGit: async () => git,
    });
    const open = async (text: string, resync?: true) =>
      openWhole(worker, {
        docId: 'd1',
        language: 'php',
        workspaceId: 'ws-a',
        text,
        ...(resync ? { resync } : {}),
      });
    const status = await open('<?php // ok\n');
    const change = async (version: number, text: string, length: number) =>
      worker.request('phpantom.change', {
        docId: 'd1',
        session: status.session,
        version,
        changes: [{ range: { start: at(0, 0), end: at(0, 0) }, text }],
        length,
      });
    assert.deepEqual(await change(2, 'x', 13), { ok: true });
    const blame = async (previous: string | null) =>
      router.gitBlame({ docId: 'd1', session: status.session, previous });
    const first = await blame(null);
    assert.ok(first && 'lines' in first);
    // The resync restarts the editor's versions at 1; one edit brings them back to 2, over other text.
    await open('<?php // edited\n', true);
    assert.deepEqual(await change(2, 'y', 17), { ok: true });
    const second = await blame(first.id);
    assert.ok(second && 'lines' in second, JSON.stringify(second));
    assert.notEqual(second.id, first.id);
    assert.deepEqual(await blame(second.id), { id: second.id });
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

test('gitBlame answers detached, without running Git, for a document waiting for its resync', async () => {
  let probes = 0;
  const { worker, router } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  // A wrong length: the worker's copy is no longer the editor's text.
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 2,
      changes: [{ range: { start: at(0, 0), end: at(0, 0) }, text: 'x' }],
      length: 99,
    }),
    { resync: true }
  );
  assert.deepEqual(
    await router.gitBlame({ docId: 'd1', session: status.session, previous: null }),
    { detached: true }
  );
  assert.equal(probes, 0);
});

test('gitBlame answers detached when the document detaches or needs a resync during the first Git lookup', async () => {
  if (process.platform === 'win32') return;
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  try {
    const git = blamingGit(bin);
    let found: (path: string) => void = () => undefined;
    const lookup = new Promise<string>((resolve) => {
      found = resolve;
    });
    const { worker, router } = await setup({
      files: { 'a/A.php': '<?php // ok\n' },
      findGit: async () => lookup,
    });
    const open = async (docId: string) =>
      openWhole(worker, { docId, language: 'php', workspaceId: 'ws-a', text: '<?php // ok\n' });
    const first = await open('d1');
    const second = await open('d2');
    const resynced = router.gitBlame({ docId: 'd1', session: first.session, previous: null });
    const closed = router.gitBlame({ docId: 'd2', session: second.session, previous: null });
    assert.deepEqual(
      await worker.request('phpantom.change', {
        docId: 'd1',
        session: first.session,
        version: 2,
        changes: [{ range: { start: at(0, 0), end: at(0, 0) }, text: 'x' }],
        length: 99,
      }),
      { resync: true }
    );
    await worker.request('phpantom.close', { docId: 'd2' });
    found(git);
    assert.deepEqual(await resynced, { detached: true });
    assert.deepEqual(await closed, { detached: true });
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

test('gitBlame answers null when the answer would not fit in an Orca answer', async () => {
  if (process.platform === 'win32') return;
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  try {
    // One commit per line, each by an author with a long name: over 900 KiB of names.
    const lines = 1000;
    const porcelain = Array.from({ length: lines }, (_, index) => {
      const hash = (index + 1).toString(16).padStart(40, '0');
      return `${hash} 1 ${index + 1} 1\nauthor ${String(index).padEnd(1000, 'n')}\nauthor-time 1\n\tx\n`;
    }).join('');
    writeFileSync(join(bin, 'blame.txt'), porcelain);
    const git = join(bin, 'git');
    writeFileSync(
      git,
      `#!/bin/sh\ncase "$*" in\n  *' rev-parse '*) echo ${'a'.repeat(40)} ;;\n  *' ls-tree '*) ${LS_TREE} ;;\n  *' config '*) exit 1 ;;\n  *' blame '*) cat > /dev/null; cat "${join(bin, 'blame.txt')}" ;;\n  *) exit 2 ;;\nesac\n`,
      { mode: 0o755 }
    );
    const text = 'x\n'.repeat(lines);
    const { worker, router } = await setup({
      files: { 'a/A.php': text },
      findGit: async () => git,
    });
    const status = await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text,
    });
    assert.equal(
      await router.gitBlame({ docId: 'd1', session: status.session, previous: null }),
      null
    );
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

test('gitBlame shares the single missing-Git log with gitBaseline', async () => {
  let probes = 0;
  const { worker, router, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const input = { docId: 'd1', session: status.session, previous: null };
  assert.equal(await router.gitBaseline(input), null);
  assert.equal(await router.gitBlame(input), null);
  assert.equal(probes, 1);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 1);
});

test('restartAll forgets the Git lookup, so the next request looks again', async () => {
  let probes = 0;
  const { worker, router, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const open = async () =>
    openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text: '<?php // ok\n' });
  const first = await open();
  assert.equal(
    await router.gitBaseline({ docId: 'd1', session: first.session, previous: null }),
    null
  );
  await router.restartAll();
  const second = await open();
  assert.equal(
    await router.gitBaseline({ docId: 'd1', session: second.session, previous: null }),
    null
  );
  assert.equal(probes, 2);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 2);
});

test('a rejecting Git lookup answers null and logs once', async () => {
  const { worker, router, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      throw new Error('lookup failed');
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const ask = () => router.gitBaseline({ docId: 'd1', session: status.session, previous: null });
  assert.equal(await ask(), null);
  assert.equal(await ask(), null);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 1);
});

test('gitBaseline answers detached for a stale session or an unknown document', async () => {
  let probes = 0;
  const { worker, router } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(await router.gitBaseline({ docId: 'd1', session: 'old', previous: 'a' }), {
    detached: true,
  });
  assert.deepEqual(
    await router.gitBaseline({ docId: 'nope', session: status.session, previous: null }),
    { detached: true }
  );
  await router.restartAll();
  assert.deepEqual(
    await router.gitBaseline({ docId: 'd1', session: status.session, previous: 'a' }),
    { detached: true }
  );
  assert.equal(probes, 0);
});

test('gitBaseline answers the committed text of an attached document', async () => {
  const git = await findGit(gitCandidates(process.env, process.platform, homedir()));
  if (git === null) return;
  const text = '<?php // committed\n';
  const { worker, router, docs, dir } = await setup({
    files: { 'a/A.php': text, 'a/composer.json': '{}' },
    findGit: async () => git,
  });
  const run = (...args: string[]) =>
    execFileSync(
      git,
      [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.org',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: join(dir, 'a') }
    );
  run('init', '-q');
  run('add', '--', 'A.php');
  run('commit', '-qm', 'first');
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  assert.equal(status.state, 'ready');
  assert.ok(docs['a/A.php']);
  const answer = await router.gitBaseline({ docId: 'd1', session: status.session, previous: null });
  assert.ok(answer !== null && !('detached' in answer));
  assert.equal(answer.text, text);
});
