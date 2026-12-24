import { dirname, join } from 'node:path';
import { mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { AttachedDocument } from '../../../../src/services/documents/attached-document.ts';
import { EditorPosts } from '../../../../src/services/documents/editor-posts.ts';
import { DocumentRegistry } from '../../../../src/services/documents/registry.ts';
import { serverEvents } from '../../../../src/services/documents/server-events.ts';
import { OpenFiles } from '../../../../src/services/lsp/open-files.ts';
import type { PoolEntry } from '../../../../src/services/lsp/server-pool.ts';
import type { PhpantomServer } from '../../../../src/services/lsp/server.ts';
import { Outbox } from '../../../../src/services/outbox.ts';
import { at, diagnosticsFor, openPhp, setup, sleep, until } from '../../../helpers/worker.ts';

function setupEvents() {
  const postsList: { event: string; payload: any; panel: string }[] = [];
  const outbox = new Outbox(
    (event, payload, options) => {
      postsList.push({ event, panel: options.panel, payload });
    },
    { delayMs: 0 }
  );
  const posts = new EditorPosts(outbox);
  const registry = new DocumentRegistry({ now: () => 1000, posts });
  const server = {
    alive: true,
    notify: () => undefined,
  } as unknown as PhpantomServer;
  const files = new OpenFiles();
  const entry: PoolEntry = {
    crashed: false,
    docs: new Set(),
    files,
    idle: null,
    restarts: [],
    root: '/a',
    server,
    starting: null,
    state: { phase: 'ready' },
  };
  const addDoc = (docId: string, panel: string, uri: string) => {
    const file = files.join(server, docId, { language: 'php', text: 'text', uri });
    const doc = new AttachedDocument({
      docId,
      entry,
      file,
      panel,
      path: '/a/A.php',
      root: '/a',
      server,
      text: 'text',
      uri,
      workspace: { branch: 'main', hostId: 'local', id: 'ws-a', name: 'a', path: '/a' },
    });
    registry.add(doc);
    entry.docs.add(docId);
    return doc;
  };
  return {
    addDoc,
    entry,
    posts,
    postsList,
    registry,
    server,
    sink: serverEvents(registry, posts),
  };
}

test('diagnostics reach every document of that file, and only those', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const world = setupEvents();
    const one = world.addDoc('d1', 'panel-1', 'file:///a/A.php');
    const two = world.addDoc('d2', 'panel-2', 'file:///a/A.php');
    const other = world.addDoc('d3', 'panel-3', 'file:///a/B.php');
    world.sink.diagnostics(world.entry, 'file:///a/A.php', [{ message: 'bad' }]);
    mock.timers.tick(10);
    const posts = world.postsList.filter((post) => post.event === 'phpantom.diagnostics');
    assert.deepEqual(
      posts.map((post) => post.payload.docId),
      ['d1', 'd2']
    );
    assert.deepEqual(
      posts.map((post) => post.panel),
      ['panel-1', 'panel-2']
    );
    assert.equal(one.diagnostics, 1);
    assert.equal(two.diagnostics, 1);
    assert.equal(other.diagnostics, 0);
    world.posts.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('a refresh is posted once per panel', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const world = setupEvents();
    world.addDoc('d1', 'panel-1', 'file:///a/A.php');
    world.addDoc('d2', 'panel-1', 'file:///a/A.php');
    world.addDoc('d3', 'panel-2', 'file:///a/A.php');
    let asked = 0;
    const refresh = world.posts.refresh.bind(world.posts);
    // Why count here: posts merges two refreshes of one panel, which would hide a second.
    world.posts.refresh = (panel, kind) => {
      asked += 1;
      refresh(panel, kind);
    };
    world.sink.refresh(world.entry, 'codeLens');
    assert.equal(asked, 2);
    mock.timers.tick(10);
    const posts = world.postsList.filter((post) => post.event === 'phpantom.refresh');
    assert.equal(posts.length, 2);
    assert.deepEqual(
      posts.map((post) => post.panel),
      ['panel-1', 'panel-2']
    );
    for (const post of posts) {
      assert.deepEqual(post.payload.kinds, ['codeLens']);
    }
    world.posts.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('an exit forgets each document, then tells its editor', () => {
  const events: string[] = [];
  const statuses: { docId: string; message?: string; state: string }[] = [];
  const posts = {
    diagnostics: () => undefined,
    dispose: () => undefined,
    dropDiagnostics: (docId: string) => {
      events.push(`drop:${docId}`);
    },
    refresh: () => undefined,
    reveal: () => undefined,
    status: (doc: { docId: string }, status: { message?: string; state: string }) => {
      events.push(`status:${doc.docId}`);
      statuses.push({ docId: doc.docId, ...status });
    },
  } as unknown as EditorPosts;
  const registry = new DocumentRegistry({ now: () => 1000, posts });
  const server = {
    alive: true,
    notify: () => undefined,
  } as unknown as PhpantomServer;
  const files = new OpenFiles();
  const entry: PoolEntry = {
    crashed: false,
    docs: new Set(),
    files,
    idle: null,
    restarts: [],
    root: '/a',
    server,
    starting: null,
    state: { phase: 'ready' },
  };
  for (const [docId, panel] of [
    ['d1', 'panel-1'],
    ['d2', 'panel-2'],
  ]) {
    const file = files.join(server, docId, {
      language: 'php',
      text: 'text',
      uri: `file:///a/${docId}.php`,
    });
    registry.add(
      new AttachedDocument({
        docId,
        entry,
        file,
        panel,
        path: `/a/${docId}.php`,
        root: '/a',
        server,
        text: 'text',
        uri: `file:///a/${docId}.php`,
        workspace: { branch: 'main', hostId: 'local', id: 'ws-a', name: 'a', path: '/a' },
      })
    );
    entry.docs.add(docId);
  }
  const sink = serverEvents(registry, posts);
  sink.exited(entry, 'PHPantom stopped: boom');
  assert.equal(registry.get('d1'), undefined);
  assert.equal(registry.get('d2'), undefined);
  assert.deepEqual(events, ['drop:d1', 'status:d1', 'drop:d2', 'status:d2']);
  assert.deepEqual(statuses, [
    { docId: 'd1', message: 'PHPantom stopped: boom', state: 'error' },
    { docId: 'd2', message: 'PHPantom stopped: boom', state: 'error' },
  ]);
});

test('posts diagnostics only for attached documents', async () => {
  const { worker, posts, started } = await setup({ files: { 'a/A.php': '<?php BAD\n' } });
  const status = await openPhp(worker, 'd1', '<?php BAD\n');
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
