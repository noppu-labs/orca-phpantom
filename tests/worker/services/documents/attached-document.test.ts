import { assert, test } from 'orca/testing';

import {
  AttachedDocument,
  type AttachedDocumentInit,
} from '../../../../src/services/documents/attached-document.ts';
import type { WorkspaceRow } from '../../../../src/services/locate/workspaces.ts';
import { OpenFiles } from '../../../../src/services/lsp/open-files.ts';
import type { PoolEntry } from '../../../../src/services/lsp/server-pool.ts';
import type { PhpantomServer } from '../../../../src/services/lsp/server.ts';
import {
  at,
  insert,
  openWhole,
  RecordingServer,
  setup,
  twoHolders,
} from '../../../helpers/worker.ts';

function recordingServer(): {
  server: PhpantomServer;
  notified: { method: string; params: any }[];
} {
  const notified: { method: string; params: any }[] = [];
  const server = {
    notify: (method: string, params: unknown) => {
      notified.push({ method, params });
    },
  } as unknown as PhpantomServer;
  return { notified, server };
}

function setupDoc(text = 'one', panel = 'panel-1') {
  const { notified, server } = recordingServer();
  const files = new OpenFiles();
  const file = files.hold(server, 'file:///a/A.php', text, 'php');
  file.holders.add('d1');
  const workspace: WorkspaceRow = {
    branch: 'main',
    hostId: 'local',
    id: 'ws-a',
    name: 'a',
    path: '/a',
  };
  const entry: PoolEntry = {
    crashed: false,
    docs: new Set(['d1']),
    files,
    idle: null,
    restarts: [],
    root: '/a',
    server,
    starting: null,
    state: { phase: 'ready' },
  };
  const init: AttachedDocumentInit = {
    docId: 'd1',
    entry,
    file,
    lastSeen: 0,
    panel,
    path: '/a/A.php',
    root: '/a',
    server,
    text,
    uri: 'file:///a/A.php',
    workspace,
  };
  const doc = new AttachedDocument(init);
  notified.length = 0;
  return { doc, entry, file, files, notified, server };
}

test('versions only rise, across a resync', () => {
  const { doc, file, notified } = setupDoc();
  assert.deepEqual(doc.change({ changes: [insert(0, 'X')], length: 4, version: 2 }), { ok: true });
  doc.resync('abcdef', 'panel-2');
  assert.equal(doc.version, 1);
  assert.equal(doc.needsResync, false);
  assert.equal(doc.panel, 'panel-2');
  doc.sendText();
  assert.deepEqual(doc.change({ changes: [insert(0, 'Y')], length: 7, version: 2 }), { ok: true });
  const versions = notified
    .filter((entry) => entry.method === 'textDocument/didChange')
    .map((entry) => entry.params.textDocument.version);
  assert.deepEqual(versions, [2, 3, 4]);
  assert.equal(file.text, 'Yabcdef');
});

test('an edit made on another tab’s text goes as the whole text', () => {
  const { doc, file, notified } = setupDoc();
  file.holders.add('d2');
  file.text = 'other tab';
  assert.deepEqual(doc.change({ changes: [insert(0, 'X')], length: 4, version: 2 }), { ok: true });
  const change = notified.find((entry) => entry.method === 'textDocument/didChange');
  assert.deepEqual(change?.params.contentChanges, [{ text: 'Xone' }]);
  assert.equal(file.text, 'Xone');
});

test('a length that differs asks for a resync, and so does every change after it', () => {
  const { doc, file, notified } = setupDoc();
  assert.deepEqual(doc.change({ changes: [insert(0, 'X')], length: 99, version: 2 }), {
    resync: true,
  });
  assert.equal(doc.needsResync, true);
  assert.equal(file.text, 'one');
  assert.deepEqual(doc.change({ changes: [insert(0, 'Y')], length: 4, version: 2 }), {
    resync: true,
  });
  assert.deepEqual(notified, []);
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
