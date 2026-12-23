import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { RecordingServer, at, openWhole, setup, sleep, until } from '../../helpers/worker.ts';

function deferred(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, promise };
}

test('restartAll tells open documents and detaches them', async () => {
  const { worker, app, posts, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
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

test('restartAll forgets the Git lookup, so the next request looks again', async () => {
  let probes = 0;
  const { worker, app, logs } = await setup({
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
  await app.commands.restart();
  const second = await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
    panel: 'panel-2',
  });
  assert.equal(second.reveal, undefined);
});

test('a restart counts only the servers that were running', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  started[0].events.exit('boom');
  assert.match(await app.commands.restart(), /nothing was running/u);
});

test('a restart sends no didClose', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await app.commands.restart();
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
});

test('nothing is posted after dispose', async () => {
  const { worker, app, posts, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  started[0].events.diagnostics(status.uri, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'queued', severity: 1 },
  ]);
  const before = posts.length;
  await app.dispose();
  await sleep(250);
  assert.equal(posts.length, before);
});

test('a restart during the binary lookup starts no server', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => {
      lookup.open();
      await gate.promise;
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
  });
  const opening = openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await lookup.promise;
  await app.commands.restart();
  gate.open();
  assert.deepEqual(await opening, { state: 'error', message: 'PHPantom was stopped' });
  assert.equal(started.length, 0);
});

test('a restart while a server starts stops that server', async () => {
  const reached = deferred();
  const gate = deferred();
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      const start = server.start.bind(server);
      server.start = async () => {
        await start();
        reached.open();
        await gate.promise;
      };
      return server;
    },
  });
  const opening = openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await reached.promise;
  await app.commands.restart();
  gate.open();
  assert.deepEqual(await opening, { state: 'error', message: 'PHPantom was stopped' });
  assert.equal(started.length, 1);
  assert.equal(started[0].server.alive, false);
});

test('dispose stops every server', async () => {
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'b/B.php': '<?php // b\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // a\n',
  });
  await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-b',
    text: '<?php // b\n',
    panel: 'panel-2',
  });
  assert.equal(started.length, 2);
  assert.equal(started[0].server.alive, true);
  assert.equal(started[1].server.alive, true);
  await app.dispose();
  assert.equal(started[0].server.alive, false);
  assert.equal(started[1].server.alive, false);
});

test('every server is told to stop before any is waited for', async () => {
  const gate = deferred();
  const starts: string[] = [];
  const ends: string[] = [];
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'b/B.php': '<?php // b\n' },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      const stop = server.stop.bind(server);
      server.stop = async () => {
        starts.push(serverOptions.root);
        await gate.promise;
        ends.push(serverOptions.root);
        await stop();
      };
      return server;
    },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // a\n',
  });
  await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-b',
    text: '<?php // b\n',
    panel: 'panel-2',
  });
  assert.equal(started.length, 2);
  const restarting = app.commands.restart();
  await until(() => starts.length === 2);
  assert.deepEqual(ends, []);
  gate.open();
  await restarting;
  assert.equal(ends.length, 2);
});

test('restart leaves half-sent opens alone', async () => {
  const text = '<?php // ok\n';
  const { worker, app } = await setup({ files: { 'a/A.php': text } });
  assert.deepEqual(
    await worker.request('phpantom.open', {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      branch: null,
      displayName: null,
      index: 0,
      chunk: text.slice(0, 5),
      last: false,
    }),
    { state: 'pending' }
  );
  await app.commands.restart();
  const answer = await worker.request('phpantom.open', {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    branch: null,
    displayName: null,
    index: 1,
    chunk: text.slice(5),
    last: true,
  });
  assert.equal(answer.state, 'ready');
});
