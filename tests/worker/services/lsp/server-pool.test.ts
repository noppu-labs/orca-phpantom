import { mock } from 'node:test';

import { assert, test } from 'orca/testing';

import { ServerPool, type ServerEventSink } from '../../../../src/services/lsp/server-pool.ts';
import type { PhpantomServer } from '../../../../src/services/lsp/server.ts';

function setup(options: { stopError?: (root: string) => boolean } = {}) {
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
  const { pool, started } = setup();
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
  const { pool, started } = setup();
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
  const { logs, pool, started } = setup({ stopError: (root) => root === '/a' });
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
    const { pool } = setup();
    const result = await pool.serverFor('/a');
    if ('error' in result) {
      throw new Error('expected a server');
    }
    pool.hold(result.entry, 'd1');
    pool.release(result.entry, 'd1');
    pool.hold(result.entry, 'd2');
    mock.timers.tick(1000);
    assert.ok(pool.entries().includes(result.entry));
    assert.equal(result.server.alive, true);
    await pool.dispose();
  } finally {
    mock.timers.reset();
  }
});
