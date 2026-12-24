import { mock } from 'node:test';

import { assert, test } from 'orca/testing';

import { ServerPool, type ServerEventSink } from '../../../../src/services/lsp/server-pool.ts';
import type { PhpantomServer } from '../../../../src/services/lsp/server.ts';
import { gate } from '../../../helpers/gate.ts';
import {
  at,
  diagnosticsFor,
  openPhp,
  RecordingServer,
  setup,
  sleep,
  until,
} from '../../../helpers/worker.ts';

function setupPool(
  options: { stopError?: (root: string) => boolean; beforeStop?: () => Promise<void> } = {}
) {
  const started: { root: string; server: PhpantomServer; attempted: boolean }[] = [];
  const logs: string[] = [];
  const sink: ServerEventSink = {
    diagnostics: () => undefined,
    exited: () => undefined,
    refresh: () => undefined,
  };
  const pool = new ServerPool({
    binary: async () => ({
      ok: true,
      path: 'phpantom_lsp',
      source: 'path',
      version: '1.1.0',
    }),
    sink,
    createServer: (_executable, root, _events) => {
      const record = {
        attempted: false,
        root,
        server: null as unknown as PhpantomServer,
      };
      let alive = false;
      const server = {
        get alive() {
          return alive;
        },
        async start() {
          alive = true;
        },
        async stop() {
          record.attempted = true;
          await options.beforeStop?.();
          if (options.stopError?.(root) ?? false) {
            throw new Error('stuck');
          }
          alive = false;
        },
        notify: () => undefined,
        request: async () => null,
      } as unknown as PhpantomServer;
      record.server = server;
      started.push(record);
      return server;
    },
    idleMs: 30,
    log: (message) => {
      logs.push(message);
    },
    onChange: () => undefined,
  });
  return { logs, pool, started };
}

test('two calls for one root start one server', async () => {
  const { pool, started } = setupPool();
  const [one, two] = await Promise.all([pool.serverFor('/a'), pool.serverFor('/a')]);
  if ('error' in one || 'error' in two) {
    throw new Error('expected a server');
  }
  assert.equal(one.entry, two.entry);
  assert.equal(one.server, two.server);
  assert.equal(started.length, 1);
  await pool.dispose();
});

test('an emptied pool starts a new server for the same root', async () => {
  const { pool, started } = setupPool();
  const first = await pool.serverFor('/a');
  if ('error' in first) {
    throw new Error('expected a server');
  }
  assert.equal(pool.empty().length, 1);
  assert.deepEqual(pool.entries(), []);
  const second = await pool.serverFor('/a');
  if ('error' in second) {
    throw new Error('expected a server');
  }
  assert.notEqual(second.entry, first.entry);
  assert.equal(started.length, 2);
  await pool.dispose();
});

test('one server that fails to stop does not keep the others', async () => {
  const { logs, pool, started } = setupPool({ stopError: (root) => root === '/a' });
  const a = await pool.serverFor('/a');
  const b = await pool.serverFor('/b');
  if ('error' in a || 'error' in b) {
    throw new Error('expected servers');
  }
  await pool.stop(pool.entries());
  assert.equal(started.length, 2);
  assert.ok(started.every((record) => record.attempted));
  assert.equal(b.server.alive, false);
  assert.ok(logs.some((line) => line.includes('did not stop cleanly for /a')));
});

test('a root held again is not stopped', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { pool } = setupPool();
    const result = await pool.serverFor('/a');
    if ('error' in result) {
      throw new Error('expected a server');
    }
    pool.hold(result.entry, 'd1');
    pool.release(result.entry, 'd1');
    mock.timers.tick(20);
    pool.hold(result.entry, 'd2');
    pool.release(result.entry, 'd2');
    // The 30 ms of the first release are over; those of the second are not.
    mock.timers.tick(20);
    assert.equal(result.server.alive, true);
    pool.hold(result.entry, 'd3');
    mock.timers.tick(1000);
    assert.ok(pool.entries().includes(result.entry));
    assert.equal(result.server.alive, true);
    await pool.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('answers detached after a server crash', async () => {
  const { worker, posts } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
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
    const status = await openPhp(worker, 'd1', text);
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
  const after = await openPhp(worker, 'd1', text);
  assert.equal(after.state, 'error');
  assert.equal(started.length, 4);
});

test('stops an idle server after the idle time', async () => {
  const { worker, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' }, idleMs: 50 });
  await openPhp(worker, 'd1', '<?php // ok\n');
  assert.equal(started[0].server.alive, true);
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  assert.ok(started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
  await until(() => !started[0].server.alive);
});

test('after a crash, the file is opened anew in the next server', async () => {
  const text = '<?php // ok\n';
  const { worker, started } = await setup({ files: { 'a/A.php': text } });
  await openPhp(worker, 'd1', text);
  started[0].events.exit('boom');
  const again = await openPhp(worker, 'd1', text);
  assert.equal(again.state, 'ready');
  assert.equal(started.length, 2);
  const first = started[1].server.notified.find((n) => n.method.startsWith('textDocument/'));
  assert.equal(first?.method, 'textDocument/didOpen');
});

test('after a crash, a root counts only the documents that came back', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'a/B.php': '<?php // b\n' },
  });
  await openPhp(worker, 'd1', '<?php // a\n');
  await openPhp(worker, 'd2', '<?php // b\n', { panel: 'panel-2' });
  started[0].events.exit('boom');
  await openPhp(worker, 'd1', '<?php // a\n');
  assert.match(app.commands.status(), /1 open document\(s\)/u);
});

test('a root that crashed while idle keeps its error', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    idleMs: 50,
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  started[0].events.exit('boom');
  await sleep(150);
  assert.match(app.commands.status(), /PHPantom stopped/u);
});

test('the idle time counts from the last close', async () => {
  const { worker, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    idleMs: 600,
  });
  const text = '<?php // ok\n';
  const open = () => openPhp(worker, 'd1', text);
  await open();
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  await open();
  await sleep(400);
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  await sleep(400);
  assert.equal(started[0].server.alive, true);
  await until(() => !started[0].server.alive);
});

test('a server that was replaced is not heard', async () => {
  const text = '<?php // ok\n';
  const { worker, started, posts } = await setup({ files: { 'a/A.php': text } });
  const status = await openPhp(worker, 'd1', text);
  started[0].events.exit('boom');
  const again = await openPhp(worker, 'd1', text);
  assert.equal(again.state, 'ready');
  assert.equal(started.length, 2);
  await sleep(300);
  const before = diagnosticsFor(posts, 'd1').length;
  started[0].events.diagnostics(status.uri, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'replaced', severity: 1 },
  ]);
  await sleep(250);
  const added = diagnosticsFor(posts, 'd1').slice(before);
  const messages: unknown[] = [];
  for (const post of added) {
    for (const diagnostic of post.payload.diagnostics as { message?: unknown }[]) {
      messages.push(diagnostic.message);
    }
  }
  assert.ok(!messages.includes('replaced'));
});

test('a server event that fails is logged, not thrown', async () => {
  const { worker, started, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  started[0].events.diagnostics(null as never, []);
  assert.ok(logs.some((line) => line.includes('handler failed')));
});

test('a server that cannot start counts as a crash', async () => {
  const { worker, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      server.start = () => Promise.reject(new Error('refused'));
      return server;
    },
  });
  let answer: any;
  for (let round = 0; round < 5; round++) {
    answer = await openPhp(worker, 'd1', '<?php // ok\n');
  }
  assert.equal(started.length, 4);
  assert.equal(answer.state, 'error');
  assert.match(answer.message, /stopped 4 times/u);
});

test('a root opened again during its idle stop gets a new server, which stays in the pool', async () => {
  const hold = gate();
  const { pool, started } = setupPool({ beforeStop: async () => hold.opened() });
  const first = await pool.serverFor('/a');
  if ('error' in first) {
    throw new Error('expected a server');
  }
  pool.hold(first.entry, 'd1');
  pool.release(first.entry, 'd1');
  await until(() => started[0].attempted);
  const second = await pool.serverFor('/a');
  if ('error' in second) {
    throw new Error('expected a server');
  }
  hold.open();
  await until(() => !started[0].server.alive);
  await sleep(10);
  assert.deepEqual(pool.entries(), [second.entry]);
  await pool.dispose();
  assert.equal(started.length, 2);
  assert.ok(started.every(({ server }) => !server.alive));
});

test('no server starts once the pool is being disposed', async () => {
  const hold = gate();
  const { pool, started } = setupPool({ beforeStop: async () => hold.opened() });
  await pool.serverFor('/a');
  const disposing = pool.dispose();
  assert.deepEqual(await pool.serverFor('/b'), { error: 'PHPantom was stopped' });
  hold.open();
  await disposing;
  assert.equal(started.length, 1);
});

test('without a setting, a server outlives its last document for a while', async () => {
  const { worker, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  await openPhp(worker, 'd1', '<?php // ok\n');
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  await sleep(200);
  assert.equal(started[0].server.alive, true);
});
