import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { at, diagnosticsFor, openWhole, setup, sleep, until } from '../../../helpers/worker.ts';

function deferred(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, promise };
}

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
    const { worker, app } = await setup({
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
    await app.leases.sweep();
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

test('a close sent during an open wins', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, app } = await setup({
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
  assert.match(app.commands.status(), /0 open document\(s\)/u);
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
