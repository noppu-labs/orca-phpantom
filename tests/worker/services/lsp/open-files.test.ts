import { assert, test } from 'orca/testing';

import { OpenFiles } from '../../../../src/services/lsp/open-files.ts';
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

test('a second holder sends its text, not a second didOpen', () => {
  const { notified, server } = recordingServer();
  const files = new OpenFiles();
  files.join(server, 'd1', { language: 'php', text: 'one', uri: 'file:///a/x.php' });
  files.join(server, 'd2', { language: 'php', text: 'two', uri: 'file:///a/x.php' });
  assert.deepEqual(
    notified.map((entry) => entry.method),
    ['textDocument/didOpen', 'textDocument/didChange']
  );
  assert.deepEqual(notified[1].params.contentChanges, [{ text: 'two' }]);
  assert.equal(notified[1].params.textDocument.version, 2);
});

test('a file spelled two ways is one file', () => {
  const { notified, server } = recordingServer();
  const files = new OpenFiles();
  const file = files.join(server, 'd1', {
    language: 'php',
    text: 'text',
    uri: 'file:///E:/a/B.php',
  });
  assert.equal(files.find('file:///e%3A/a/B.php'), file);
  assert.equal(notified.filter((entry) => entry.method === 'textDocument/didOpen').length, 1);
});

test('a file closes when its last document leaves, and not before', () => {
  const { notified, server } = recordingServer();
  const files = new OpenFiles();
  const uri = 'file:///a/x.php';
  const file = files.join(server, 'd1', { language: 'php', text: 'text', uri });
  files.join(server, 'd2', { language: 'php', text: 'text', uri });
  assert.deepEqual([...file.holders], ['d1', 'd2']);
  assert.deepEqual(files.leave(server, 'd1', uri), ['d2']);
  assert.equal(files.find('file:///a/x.php'), file);
  assert.ok(!notified.some(({ method }) => method === 'textDocument/didClose'));
  assert.deepEqual(files.leave(server, 'd2', uri), []);
  assert.equal(files.find('file:///a/x.php'), undefined);
  assert.deepEqual(notified.at(-1), {
    method: 'textDocument/didClose',
    params: { textDocument: { uri } },
  });
});
