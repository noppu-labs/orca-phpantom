import { assert, test } from 'orca/testing';

import { at, insert, openWhole, RecordingServer, setup, twoHolders } from '../../helpers/worker.ts';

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

test('PHPantom gets the document URI in textDocument requests only, and the signal in every one', async () => {
  const asked: { method: string; params: unknown; signal: AbortSignal | undefined }[] = [];
  const { app, worker } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    server: (serverOptions) => {
      const server = new RecordingServer(serverOptions);
      server.request = async (method, params, signal) => {
        asked.push({ method, params, signal });
        return null;
      };
      return server;
    },
  });
  const { session, uri } = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const { signal } = new AbortController();
  const position = at(0, 0);
  for (const [method, params] of [
    ['textDocument/hover', { position }],
    ['codeLens/resolve', { data: 1 }],
  ] as const) {
    assert.deepEqual(await app.requests.request({ docId: 'd1', session, method, params }, signal), {
      result: null,
    });
  }
  assert.deepEqual(
    asked.map(({ method, params }) => ({ method, params })),
    [
      { method: 'textDocument/hover', params: { position, textDocument: { uri } } },
      { method: 'codeLens/resolve', params: { data: 1 } },
    ]
  );
  assert.ok(asked.every((request) => request.signal === signal));
});
