import { assert, test } from 'orca/testing';

import {
  AttachedDocument,
  type AttachedDocumentInit,
} from '../../../../src/services/documents/attached-document.ts';
import type { WorkspaceRow } from '../../../../src/services/locate/workspaces.ts';
import { OpenFiles } from '../../../../src/services/lsp/open-files.ts';
import type { PoolEntry } from '../../../../src/services/lsp/server-pool.ts';
import type { PhpantomServer } from '../../../../src/services/lsp/server.ts';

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

const at = (line: number, character: number) => ({ line, character });
const insert = (character: number, what: string) => ({
  range: { start: at(0, character), end: at(0, character) },
  text: what,
});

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
