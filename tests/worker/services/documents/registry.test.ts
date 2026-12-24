import { assert, test } from 'orca/testing';

import { AttachedDocument } from '../../../../src/services/documents/attached-document.ts';
import { EditorPosts } from '../../../../src/services/documents/editor-posts.ts';
import { DocumentRegistry } from '../../../../src/services/documents/registry.ts';
import { OpenFiles } from '../../../../src/services/lsp/open-files.ts';
import type { PoolEntry } from '../../../../src/services/lsp/server-pool.ts';
import type { PhpantomServer } from '../../../../src/services/lsp/server.ts';
import { Outbox } from '../../../../src/services/outbox.ts';

function setup() {
  let clock = 1000;
  const posts = new EditorPosts(new Outbox(() => undefined, { delayMs: 10_000 }));
  const registry = new DocumentRegistry({
    posts,
    now: () => clock,
  });
  const server = {
    alive: true,
    notify: () => undefined,
  } as unknown as PhpantomServer;
  const files = new OpenFiles();
  const file = files.join(server, 'd1', { language: 'php', text: 'text', uri: 'file:///a/A.php' });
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
  const doc = new AttachedDocument({
    docId: 'd1',
    entry,
    file,
    panel: 'panel-1',
    path: '/a/A.php',
    root: '/a',
    server,
    text: 'text',
    uri: 'file:///a/A.php',
    workspace: { branch: 'main', hostId: 'local', id: 'ws-a', name: 'a', path: '/a' },
  });
  return {
    advance: (ms: number) => {
      clock += ms;
    },
    doc,
    posts,
    registry,
  };
}

test('finding a document renews its lease, under the current session only', () => {
  const { advance, doc, posts, registry } = setup();
  registry.add(doc);
  assert.equal(doc.lastSeen, 1000);
  advance(500);
  assert.equal(registry.attached('d1', registry.session), doc);
  assert.equal(doc.lastSeen, 1500);
  advance(500);
  assert.equal(registry.attached('d1', 'an-older-session'), null);
  assert.equal(doc.lastSeen, 1500);
  posts.dispose();
});
