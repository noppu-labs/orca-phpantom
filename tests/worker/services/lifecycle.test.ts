import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { gate } from '../../helpers/gate.ts';
import {
  at,
  openPhp,
  RecordingServer,
  sendChunk,
  setup,
  sleep,
  until,
} from '../../helpers/worker.ts';

test('a restart tells open documents and detaches them', async () => {
  const { worker, app, posts, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  assert.match(await app.commands.restart(), /stopped 1 server/u);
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
  assert.equal((await openPhp(worker, 'd1', '<?php // ok\n')).state, 'ready');
  assert.equal(started.length, 2);
});

test('a restart forgets the Git lookup, so the next request looks again', async () => {
  let probes = 0;
  const { worker, app, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const open = async () => openPhp(worker, 'd1', '<?php // ok\n');
  const first = await open();
  assert.equal(
    await app.git.gitBaseline({ docId: 'd1', session: first.session, previous: null }),
    null
  );
  await app.commands.restart();
  const second = await open();
  assert.equal(
    await app.git.gitBaseline({ docId: 'd1', session: second.session, previous: null }),
    null
  );
  assert.equal(probes, 2);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 2);
});

test('a restart forgets where navigation was going', async () => {
  const yText = '<?php\nclass Y {}\n';
  const { worker, docs, app } = await setup({
    files: {
      'a/composer.json': '{}',
      'a/app/A.php': '<?php // ok\n',
      'a/vendor/x/Y.php': yText,
    },
  });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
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
  await app.commands.restart();
  const second = await openPhp(worker, 'd2', yText, { panel: 'panel-2' });
  // The reveal was the only way to that file: the walk skips vendor.
  assert.deepEqual(second, { state: 'single-file', reason: 'no-file' });
});

test('a restart counts only the servers that were running', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  started[0].events.exit('boom');
  assert.match(await app.commands.restart(), /nothing was running/u);
});

test('a restart sends no didClose', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  await app.commands.restart();
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
});

test('nothing is posted after dispose', async () => {
  const { worker, app, posts, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  started[0].events.diagnostics(status.uri, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'queued', severity: 1 },
  ]);
  const before = posts.length;
  await app.dispose();
  await sleep(250);
  assert.equal(posts.length, before);
});

test('a restart during the binary lookup starts no server', async () => {
  const lookup = gate();
  const hold = gate();
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => {
      lookup.open();
      await hold.opened();
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
  });
  const opening = openPhp(worker, 'd1', '<?php // ok\n');
  await lookup.opened();
  await app.commands.restart();
  hold.open();
  assert.deepEqual(await opening, { state: 'error', message: 'PHPantom was stopped' });
  assert.equal(started.length, 0);
});

test('a restart while a server starts stops that server', async () => {
  const reached = gate();
  const hold = gate();
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      const start = server.start.bind(server);
      server.start = async () => {
        await start();
        reached.open();
        await hold.opened();
      };
      return server;
    },
  });
  const opening = openPhp(worker, 'd1', '<?php // ok\n');
  await reached.opened();
  await app.commands.restart();
  hold.open();
  assert.deepEqual(await opening, { state: 'error', message: 'PHPantom was stopped' });
  assert.equal(started.length, 1);
  assert.equal(started[0].server.alive, false);
});

test('dispose stops every server', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'b/B.php': '<?php // b\n' },
  });
  await openPhp(worker, 'd1', '<?php // a\n');
  await openPhp(worker, 'd2', '<?php // b\n', { workspaceId: 'ws-b', panel: 'panel-2' });
  assert.equal(started.length, 2);
  assert.equal(started[0].server.alive, true);
  assert.equal(started[1].server.alive, true);
  await app.dispose();
  assert.equal(started[0].server.alive, false);
  assert.equal(started[1].server.alive, false);
});

test('every server is told to stop before any is waited for', async () => {
  const hold = gate();
  const starts: string[] = [];
  const ends: string[] = [];
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'b/B.php': '<?php // b\n' },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      const stop = server.stop.bind(server);
      server.stop = async () => {
        starts.push(serverOptions.root);
        await hold.opened();
        ends.push(serverOptions.root);
        await stop();
      };
      return server;
    },
  });
  await openPhp(worker, 'd1', '<?php // a\n');
  await openPhp(worker, 'd2', '<?php // b\n', { workspaceId: 'ws-b', panel: 'panel-2' });
  assert.equal(started.length, 2);
  const restarting = app.commands.restart();
  await until(() => starts.length === 2);
  assert.deepEqual(ends, []);
  hold.open();
  await restarting;
  assert.equal(ends.length, 2);
});

test('restart leaves half-sent opens alone', async () => {
  const text = '<?php // ok\n';
  const { worker, app } = await setup({ files: { 'a/A.php': text } });
  assert.deepEqual(
    await sendChunk(worker, 'd1', { index: 0, chunk: text.slice(0, 5), last: false }),
    { state: 'pending' }
  );
  await app.commands.restart();
  const answer = await sendChunk(worker, 'd1', { index: 1, chunk: text.slice(5), last: true });
  assert.equal(answer.state, 'ready');
});

test('a file opened again while a restart waits for the servers stays attached', async () => {
  const text = '<?php // ok\n';
  const hold = gate();
  let stops = 0;
  const { worker, app, started } = await setup({
    files: { 'a/A.php': text },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      const stop = server.stop.bind(server);
      server.stop = async () => {
        stops += 1;
        await hold.opened();
        await stop();
      };
      return server;
    },
  });
  await openPhp(worker, 'd1', text);
  const restarting = app.commands.restart();
  await until(() => stops === 1);
  const again = await openPhp(worker, 'd1', text);
  assert.equal(again.state, 'ready');
  hold.open();
  await restarting;
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'd1', session: again.session }), {
    ok: true,
  });
  assert.match(app.commands.status(), /ready, 1 open document\(s\)/u);
  assert.equal(started.length, 2);
  assert.equal(started[1].server.alive, true);
});

test('after dispose, a lookup that fails and a late sweep change nothing and say nothing', async () => {
  let clock = 1_000_000;
  const lookup = gate();
  const hold = gate();
  const { worker, app, statuses, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    now: () => clock,
    resolve: async () => {
      lookup.open();
      await hold.opened();
      return { ok: false, message: 'too late' };
    },
    sweepMs: 60_000,
  });
  const opening = openPhp(worker, 'd1', '<?php // ok\n');
  await lookup.opened();
  await app.dispose();
  const shown = statuses.length;
  hold.open();
  assert.equal((await opening).state, 'error');
  const logged = logs.length;
  clock += 3_600_000;
  await app.leases.sweep();
  assert.equal(logs.length, logged);
  // Longer than the second between two status bar updates.
  await sleep(1100);
  assert.equal(statuses.length, shown);
});
