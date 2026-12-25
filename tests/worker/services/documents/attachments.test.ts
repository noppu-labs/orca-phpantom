import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { gate } from '../../../helpers/gate.ts';
import {
  at,
  diagnosticsFor,
  insert,
  openPhp,
  RecordingServer,
  remove,
  sendChunk,
  serverText,
  setup,
  sleep,
  twoHolders,
  until,
} from '../../../helpers/worker.ts';

test('attaches a document and answers hover through the server', async () => {
  const { worker, docs } = await setup({ files: { 'a/app/A.php': '<?php // ok\n' } });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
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
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  const again = await openPhp(worker, 'd1', '<?php // edited\n', { resync: true });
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
  const first = await openPhp(worker, 'd1', text);
  // Queued for d1 just before the re-attach: it must never be delivered.
  started[0].events.diagnostics(first.uri, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'stale-from-a', severity: 1 },
  ]);
  const second = await openPhp(worker, 'd1', text, { workspaceId: 'ws-b' });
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
  const first = await openPhp(worker, 'd1', text);
  started[0].events.diagnostics(first.uri, [
    { range: { start: at(0, 0), end: at(0, 1) }, message: 'stale-from-a', severity: 1 },
  ]);
  assert.deepEqual(await openPhp(worker, 'd1', '<?php // found nowhere\n'), {
    state: 'single-file',
    reason: 'no-file',
  });
  await sleep(400);
  assert.deepEqual(diagnosticsFor(posts, 'd1'), []);
});

test('a document joining an open file gets the diagnostics PHPantom already published', async () => {
  // Why: the same text sends PHPantom nothing, so it publishes nothing new for the second tab.
  const { worker, posts } = await setup({ files: { 'a/A.php': '<?php BAD\n' } });
  await openPhp(worker, 'd1', '<?php BAD\n');
  await until(() => diagnosticsFor(posts, 'd1').length === 1);
  await openPhp(worker, 'd2', '<?php BAD\n', { panel: 'panel-2' });
  await until(() => diagnosticsFor(posts, 'd2').length === 1);
  const post = diagnosticsFor(posts, 'd2')[0];
  assert.equal(post.panel, 'panel-2');
  assert.deepEqual(post.payload.diagnostics, diagnosticsFor(posts, 'd1')[0].payload.diagnostics);
});

test('a resync open of a document the worker does not know attaches it in full', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openPhp(worker, 'unknown', '<?php // ok\n', { resync: true });
  assert.equal(status.state, 'ready');
});

test('a close and a release each drop a half-sent open', async () => {
  const text = '<?php // ok\n';
  {
    const { worker } = await setup({ files: { 'a/A.php': text } });
    await openPhp(worker, 'd1', text);
    assert.deepEqual(await sendChunk(worker, 'd1', { index: 0, chunk: 'x', last: false }), {
      state: 'pending',
    });
    assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
    const answer = await sendChunk(worker, 'd1', { index: 1, chunk: 'y', last: true });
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
    await openPhp(worker, 'd1', text);
    assert.deepEqual(await sendChunk(worker, 'd1', { index: 0, chunk: 'x', last: false }), {
      state: 'pending',
    });
    clock += 1000;
    await app.leases.sweep();
    const answer = await sendChunk(worker, 'd1', { index: 1, chunk: 'y', last: true });
    assert.equal(answer.state, 'error');
    assert.match(answer.message, /out of order/u);
  }
});

test('an open sent behind a close arrives whole', async () => {
  const text = '<?php // ok\n';
  const lookup = gate();
  const hold = gate();
  const { worker } = await setup({
    files: { 'a/A.php': text },
    resolve: async () => {
      lookup.open();
      await hold.opened();
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
  });
  const opening = openPhp(worker, 'd1', text);
  await lookup.opened();
  const closing = worker.request('phpantom.close', { docId: 'd1' });
  assert.deepEqual(
    await sendChunk(worker, 'd1', { index: 0, chunk: text.slice(0, 5), last: false }),
    { state: 'pending' }
  );
  hold.open();
  await opening;
  await closing;
  const answer = await sendChunk(worker, 'd1', { index: 1, chunk: text.slice(5), last: true });
  assert.equal(answer.state, 'ready');
});

test('a close sent during an open wins', async () => {
  const lookup = gate();
  const hold = gate();
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => {
      lookup.open();
      await hold.opened();
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
  });
  const opening = openPhp(worker, 'd1', '<?php // ok\n');
  await lookup.opened();
  const closing = worker.request('phpantom.close', { docId: 'd1' });
  hold.open();
  await opening;
  await closing;
  assert.match(app.commands.status(), /0 open document\(s\)/u);
});

test('a resync moves the document to its new panel', async () => {
  const { worker, posts } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  await sleep(250);
  const before = diagnosticsFor(posts, 'd1').length;
  const resynced = await openPhp(worker, 'd1', '<?php BAD\n', { panel: 'panel-2', resync: true });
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

test('a vendor file is found while it is open, and after it closes until 50 others were opened', async () => {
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
  const status = await openPhp(worker, 'd0', '<?php // ok\n');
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
  const first = await openPhp(worker, 'd1', yText);
  assert.equal(first.state, 'ready');
  assert.equal(first.uri, target);
  const openFile = (docId: string, index: number) =>
    openPhp(worker, docId, `<?php // file ${index}\n`);
  for (let i = 0; i < 50; i++) {
    assert.equal((await openFile(`f${i}`, i)).state, 'ready');
  }
  const second = await openPhp(worker, 'd2', yText, { panel: 'panel-2' });
  assert.equal(second.state, 'ready');
  assert.equal(second.uri, target);
  for (const docId of ['d1', 'd2']) {
    assert.deepEqual(await worker.request('phpantom.close', { docId }), { ok: true });
  }
  for (let i = 0; i < 49; i++) {
    assert.equal((await openFile(`f${i}`, i)).state, 'ready');
  }
  const kept = await openPhp(worker, 'd1', yText);
  assert.equal(kept.uri, target);
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  for (let i = 0; i < 50; i++) {
    assert.equal((await openFile(`f${i}`, i)).state, 'ready');
  }
  const third = await openPhp(worker, 'd3', yText, { panel: 'panel-3' });
  assert.deepEqual(third, { state: 'single-file', reason: 'no-file' });
});

test('a chunk out of order is refused', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  assert.deepEqual(await sendChunk(worker, 'd1', { index: 0, chunk: '<?php ', last: false }), {
    state: 'pending',
  });
  const answer = await sendChunk(worker, 'd1', { index: 2, chunk: '// ok\n', last: true });
  assert.equal(answer.state, 'error');
  assert.match(answer.message, /out of order/u);
});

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
  const one = await openPhp(harness.worker, 'd1', saved);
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
  const two = await openPhp(harness.worker, 'd2', saved, { panel: 'panel-2' });
  assert.equal(two.uri, one.uri);
  assert.equal(await serverText(harness.started), saved);
  assert.deepEqual(await change('d1', 3, [insert(0, 'Q')], 17), { ok: true });
  assert.equal(await serverText(harness.started), 'Q<?phpabcd // ok\n');
});

test('a departing holder sends nothing when every other holder waits for its resync', async () => {
  const text = '<?php // ok\n';
  const { worker, started } = await setup({ files: { 'a/A.php': text } });
  const first = await openPhp(worker, 'f1', text);
  await openPhp(worker, 'f2', text, { panel: 'panel-2' });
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

test('a server that cannot start leaves the reveal for the next try', async () => {
  const yText = '<?php\nclass Y {}\n';
  let broken = false;
  const { worker, app, docs, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n', 'b/composer.json': '{}', 'b/Y.php': yText },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      if (broken) {
        server.start = async () => {
          throw new Error('no such luck');
        };
      }
      return server;
    },
  });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  const range = { start: at(1, 6), end: at(1, 7) };
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: pathToFileURL(docs['b/Y.php']).href,
      range,
    }),
    { opened: true }
  );
  broken = true;
  assert.equal((await openPhp(worker, 'd2', yText)).state, 'error');
  assert.match(app.commands.status(), /could not start: no such luck/u);
  broken = false;
  const second = await openPhp(worker, 'd2', yText);
  assert.equal(second.state, 'ready');
  assert.deepEqual(second.reveal, range);
  assert.equal(started.length, 3);
});
