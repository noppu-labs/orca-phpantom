import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import {
  RecordingServer,
  at,
  diagnosticsFor,
  openWhole,
  setup,
  sleep,
  until,
} from '../../helpers/worker.ts';

function deferred(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, promise };
}

test('after a crash, the file is opened anew in the next server', async () => {
  const text = '<?php // ok\n';
  const { worker, started } = await setup({ files: { 'a/A.php': text } });
  await openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text });
  started[0].events.exit('boom');
  const again = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  assert.equal(again.state, 'ready');
  assert.equal(started.length, 2);
  const first = started[1].server.notified.find((n) => n.method.startsWith('textDocument/'));
  assert.equal(first?.method, 'textDocument/didOpen');
});

test('after a crash, a root counts only the documents that came back', async () => {
  const { worker, router, started } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'a/B.php': '<?php // b\n' },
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
    workspaceId: 'ws-a',
    text: '<?php // b\n',
    panel: 'panel-2',
  });
  started[0].events.exit('boom');
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // a\n',
  });
  assert.match(router.describe(), /1 open document\(s\)/u);
});

test('a root that crashed while idle keeps its error', async () => {
  const { worker, router, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    idleMs: 50,
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  started[0].events.exit('boom');
  await sleep(150);
  assert.match(router.describe(), /PHPantom stopped/u);
});

test('the idle time counts from the last close', async () => {
  const { worker, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    idleMs: 600,
  });
  const text = '<?php // ok\n';
  const open = () => openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text });
  await open();
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  await open();
  await sleep(400);
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  await sleep(400);
  assert.equal(started[0].server.alive, true);
  await until(() => !started[0].server.alive);
});

test('a restart forgets where navigation was going', async () => {
  const yText = '<?php\nclass Y {}\n';
  const { worker, docs, router } = await setup({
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
  await router.restartAll();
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
  const { worker, router, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  started[0].events.exit('boom');
  assert.match(await router.restartAll(), /nothing was running/u);
});

test('a restart sends no didClose', async () => {
  const { worker, router, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await router.restartAll();
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
});

test('a close and a release each drop a half-sent open', async () => {
  const text = '<?php // ok\n';
  {
    const { worker } = await setup({ files: { 'a/A.php': text } });
    await openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text });
    assert.deepEqual(
      await worker.request('phpantom.open', {
        docId: 'd1',
        language: 'php',
        workspaceId: 'ws-a',
        branch: null,
        displayName: null,
        index: 0,
        chunk: 'x',
        last: false,
      }),
      { state: 'pending' }
    );
    assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
    const answer = await worker.request('phpantom.open', {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      branch: null,
      displayName: null,
      index: 1,
      chunk: 'y',
      last: true,
    });
    assert.equal(answer.state, 'error');
    assert.match(answer.message, /out of order/u);
  }
  {
    let clock = 1_000_000;
    const { worker, router } = await setup({
      files: { 'a/A.php': text },
      leaseMs: 150,
      sweepMs: 1e9,
      now: () => clock,
    });
    await openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text });
    assert.deepEqual(
      await worker.request('phpantom.open', {
        docId: 'd1',
        language: 'php',
        workspaceId: 'ws-a',
        branch: null,
        displayName: null,
        index: 0,
        chunk: 'x',
        last: false,
      }),
      { state: 'pending' }
    );
    clock += 1000;
    await router.sweep();
    const answer = await worker.request('phpantom.open', {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      branch: null,
      displayName: null,
      index: 1,
      chunk: 'y',
      last: true,
    });
    assert.equal(answer.state, 'error');
    assert.match(answer.message, /out of order/u);
  }
});

test('an open sent behind a close arrives whole', async () => {
  const text = '<?php // ok\n';
  const lookup = deferred();
  const gate = deferred();
  const { worker } = await setup({
    files: { 'a/A.php': text },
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
    text,
  });
  await lookup.promise;
  const closing = worker.request('phpantom.close', { docId: 'd1' });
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
  gate.open();
  await opening;
  await closing;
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

test('nothing is posted after dispose', async () => {
  const { worker, router, posts, started } = await setup({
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
  await router.dispose();
  await sleep(250);
  assert.equal(posts.length, before);
});

test('a restart during the binary lookup starts no server', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, router, started } = await setup({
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
  await router.restartAll();
  gate.open();
  assert.deepEqual(await opening, { state: 'error', message: 'PHPantom was stopped' });
  assert.equal(started.length, 0);
});

test('a restart while a server starts stops that server', async () => {
  const reached = deferred();
  const gate = deferred();
  const { worker, router, started } = await setup({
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
  await router.restartAll();
  gate.open();
  assert.deepEqual(await opening, { state: 'error', message: 'PHPantom was stopped' });
  assert.equal(started.length, 1);
  assert.equal(started[0].server.alive, false);
});

test('a close sent during an open wins', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, router } = await setup({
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
  const closing = worker.request('phpantom.close', { docId: 'd1' });
  gate.open();
  await opening;
  await closing;
  assert.match(router.describe(), /0 open document\(s\)/u);
});

test('a ping that arrives as the sweep runs keeps the document', async () => {
  let clock = 1_000_000;
  const { worker, router } = await setup({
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
  clock += 1000;
  const swept = router.sweep();
  const ping = worker.request('phpantom.ping', { docId: 'd1', session: status.session });
  assert.deepEqual(await ping, { ok: true });
  await swept;
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { ok: true }
  );
});

test('refreshes of several kinds go out as one post', async () => {
  const { worker, posts, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await sleep(250);
  const before = posts.filter((p) => p.event === 'phpantom.refresh').length;
  started[0].events.refresh('codeLens');
  started[0].events.refresh('semanticTokens');
  await until(() => posts.filter((p) => p.event === 'phpantom.refresh').length > before);
  await sleep(250);
  const refreshes = posts.filter((p) => p.event === 'phpantom.refresh').slice(before);
  assert.equal(refreshes.length, 1);
  assert.deepEqual(refreshes[0].payload, { kinds: ['codeLens', 'semanticTokens'] });
});

test('a server that was replaced is not heard', async () => {
  const text = '<?php // ok\n';
  const { worker, started, posts } = await setup({ files: { 'a/A.php': text } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  started[0].events.exit('boom');
  const again = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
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
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  started[0].events.diagnostics(null as never, []);
  assert.ok(logs.some((line) => line.includes('handler failed')));
});

test('a resync moves the document to its new panel', async () => {
  const { worker, posts } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await sleep(250);
  const before = diagnosticsFor(posts, 'd1').length;
  const resynced = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php BAD\n',
    resync: true,
    panel: 'panel-2',
  });
  assert.equal(resynced.state, 'ready');
  await until(() =>
    diagnosticsFor(posts, 'd1')
      .slice(before)
      .some((p) => p.payload.diagnostics.length === 1)
  );
  const post = diagnosticsFor(posts, 'd1')
    .slice(before)
    .find((p) => p.payload.diagnostics.length === 1)!;
  assert.equal(post.panel, 'panel-2');
});

test('a lookup begun before a settings change is not the one shown', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, router, logs } = await setup({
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
  router.forgetBinary();
  gate.open();
  const status = await opening;
  assert.equal(status.state, 'ready');
  assert.ok(!logs.some((line) => line.includes('Using PHPantom')));
  assert.ok(!router.describe().includes('1.1.0'));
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
    answer = await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // ok\n',
    });
  }
  assert.equal(started.length, 4);
  assert.equal(answer.state, 'error');
  assert.match(answer.message, /stopped 4 times/u);
});

test('a vendor file is found while it is open, and for the next 50 files', async () => {
  const yText = '<?php\nclass Y {}\n';
  const files: Record<string, string> = {
    'a/composer.json': '{}',
    'a/app/A.php': '<?php // ok\n',
    'a/vendor/x/Y.php': yText,
  };
  for (let i = 0; i < 50; i++) {
    files[`a/app/other/F${i}.php`] = `<?php // file ${i}\n`;
  }
  const { worker, docs } = await setup({ files });
  const status = await openWhole(worker, {
    docId: 'd0',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const target = pathToFileURL(docs['a/vendor/x/Y.php']).href;
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd0',
      session: status.session,
      uri: target,
      range: { start: at(1, 6), end: at(1, 7) },
    }),
    { opened: true }
  );
  const first = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
  });
  assert.equal(first.state, 'ready');
  assert.equal(first.uri, target);
  const openFile = (docId: string, index: number) =>
    worker.request('phpantom.open', {
      docId,
      language: 'php',
      workspaceId: 'ws-a',
      branch: null,
      displayName: null,
      index: 0,
      chunk: `<?php // file ${index}\n`,
      last: true,
    });
  for (let i = 0; i < 50; i++) {
    assert.equal((await openFile(`f${i}`, i)).state, 'ready');
  }
  const second = await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
    panel: 'panel-2',
  });
  assert.equal(second.state, 'ready');
  assert.equal(second.uri, target);
  for (const docId of ['d1', 'd2']) {
    assert.deepEqual(await worker.request('phpantom.close', { docId }), { ok: true });
  }
  for (let i = 0; i < 50; i++) {
    assert.equal((await openFile(`f${i}`, i)).state, 'ready');
  }
  const third = await openWhole(worker, {
    docId: 'd3',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
    panel: 'panel-3',
  });
  assert.deepEqual(third, { state: 'single-file', reason: 'no-file' });
});

test('each chunk of an open renews the lease', async () => {
  let clock = 1_000_000;
  const { worker, router } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  clock += 100;
  assert.deepEqual(
    await worker.request('phpantom.open', {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      branch: null,
      displayName: null,
      index: 0,
      chunk: 'x',
      last: false,
    }),
    { state: 'pending' }
  );
  clock += 100;
  await router.sweep();
  assert.match(router.describe(), /1 open document\(s\)/u);
});

test('a download shows in the status bar while it runs', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, statuses } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async (options) => {
      options.onDownload?.();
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
  let downloading = statuses.some((status) => status.icon === 'download');
  const deadline = Date.now() + 4000;
  while (!downloading && Date.now() < deadline) {
    await sleep(10);
    downloading = statuses.some((status) => status.icon === 'download');
  }
  gate.open();
  const status = await opening;
  assert.equal(status.state, 'ready');
  assert.equal(downloading, true);
});

test('a request cut off by a crash answers detached', async () => {
  const text = '<?php // ok\n';
  const { worker } = await setup({ files: { 'a/A.php': text } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  const changing = worker.request('phpantom.change', {
    docId: 'd1',
    session: status.session,
    version: 2,
    changes: [{ range: { start: at(0, 0), end: at(0, 0) }, text: 'CRASH' }],
    length: text.length + 5,
  });
  const hover = worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/hover',
    params: { position: at(0, 0) },
  });
  assert.deepEqual(await changing, { ok: true });
  assert.deepEqual(await hover, { detached: true });
});

test('the same status is sent once', async () => {
  const { worker, statuses, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await until(() => statuses.length > 0);
  await sleep(1100);
  started[0].events.progress({ phase: 'ready' });
  await sleep(1100);
  started[0].events.progress({ phase: 'ready' });
  await sleep(50);
  for (let index = 1; index < statuses.length; index++) {
    assert.notDeepEqual(statuses[index], statuses[index - 1]);
  }
});

test('a chunk out of order is refused', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  assert.deepEqual(
    await worker.request('phpantom.open', {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      branch: null,
      displayName: null,
      index: 0,
      chunk: '<?php ',
      last: false,
    }),
    { state: 'pending' }
  );
  const answer = await worker.request('phpantom.open', {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    branch: null,
    displayName: null,
    index: 2,
    chunk: '// ok\n',
    last: true,
  });
  assert.equal(answer.state, 'error');
  assert.match(answer.message, /out of order/u);
});

test('dispose stops every server', async () => {
  const { worker, router, started } = await setup({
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
  await router.dispose();
  assert.equal(started[0].server.alive, false);
  assert.equal(started[1].server.alive, false);
});

test('every server is told to stop before any is waited for', async () => {
  const gate = deferred();
  const starts: string[] = [];
  const ends: string[] = [];
  const { worker, router, started } = await setup({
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
  const restarting = router.restartAll();
  await until(() => starts.length === 2);
  assert.deepEqual(ends, []);
  gate.open();
  await restarting;
  assert.equal(ends.length, 2);
});

test('restart leaves half-sent opens alone', async () => {
  const text = '<?php // ok\n';
  const { worker, router } = await setup({ files: { 'a/A.php': text } });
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
  await router.restartAll();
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
