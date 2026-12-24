import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import type { LspRange } from '../../../src/protocol.ts';
import { at, openWhole, setup, until } from '../../helpers/worker.ts';

test('navigate stores a reveal that the next open of that file picks up', async () => {
  const yText = '<?php\nclass Y {}\n';
  const { worker, docs, opened, posts, started } = await setup({
    files: {
      'a/composer.json': '{}',
      'a/app/A.php': '<?php // ok\n',
      'a/vendor/x/Y.php': yText,
      'a/vendor/x/composer.json': '{}',
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const range: LspRange = { start: at(1, 6), end: at(1, 7) };
  const target = pathToFileURL(docs['a/vendor/x/Y.php']).href;
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: target,
      range,
    }),
    { opened: true }
  );
  assert.deepEqual(opened, [{ workspaceId: 'ws-a', path: 'vendor/x/Y.php' }]);
  const second = await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
    panel: 'panel-2',
  });
  assert.equal(second.state, 'ready');
  assert.equal(second.uri, target);
  assert.deepEqual(second.reveal, range);
  // The vendor package has its own composer.json, but it belongs to the project's server.
  assert.equal(started.length, 1);

  // Already open in another tab: that tab is told, and editor.open still focuses it.
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: target,
      range,
    }),
    { opened: true }
  );
  await until(() => posts.some((p) => p.event === 'phpantom.reveal'));
  assert.deepEqual(
    posts.find((p) => p.event === 'phpantom.reveal'),
    { event: 'phpantom.reveal', payload: { docId: 'd2', range }, panel: 'panel-2' }
  );
  assert.equal(opened.length, 2);

  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: 'https://example.com/x.php',
      range,
    }),
    { opened: false, reason: 'not-a-file' }
  );
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: 'file:///nowhere/x.php',
      range,
    }),
    { opened: false, reason: 'outside-workspace' }
  );
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: pathToFileURL(join(dirname(docs['a/app/A.php']), 'Missing.php')).href,
      range,
    }),
    { opened: false, reason: 'failed' }
  );
});

test('a vendor file opened by navigation is found again after its document was released', async () => {
  const yText = '<?php\nclass Y {}\n';
  const { worker, docs } = await setup({
    files: { 'a/composer.json': '{}', 'a/app/A.php': '<?php // ok\n', 'a/vendor/x/Y.php': yText },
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
  assert.equal(
    (
      await openWhole(worker, {
        docId: 'd2',
        language: 'php',
        workspaceId: 'ws-a',
        text: yText,
        panel: 'panel-2',
      })
    ).uri,
    target
  );
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd2' }), { ok: true });
  // The tab is shown again: a new frame, no pending reveal, and the walk skips vendor.
  const again = await openWhole(worker, {
    docId: 'd3',
    language: 'php',
    workspaceId: 'ws-a',
    text: yText,
    panel: 'panel-3',
  });
  assert.equal(again.state, 'ready');
  assert.equal(again.uri, target);
});

test('navigate to a missing file or to a folder fails', async () => {
  const { worker, dir } = await setup({ files: { 'a/A.php': '<?php // ok\n', 'a/sub/x.txt': '' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const range: LspRange = { start: at(0, 0), end: at(0, 0) };
  for (const target of [join(dir, 'a', 'Missing.php'), join(dir, 'a', 'sub')]) {
    assert.deepEqual(
      await worker.request('phpantom.navigate', {
        docId: 'd1',
        session: status.session,
        uri: pathToFileURL(target).href,
        range,
      }),
      { opened: false, reason: 'failed' }
    );
  }
});

test('a tab that opens before editor.open answers still gets the reveal', async () => {
  const yText = '<?php\nclass Y {}\n';
  const range: LspRange = { start: at(1, 6), end: at(1, 7) };
  let openTarget: () => Promise<void> = async () => undefined;
  const { worker, docs } = await setup({
    files: { 'a/A.php': '<?php // ok\n', 'a/Y.php': yText },
    whileOpening: async () => openTarget(),
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  let target: any;
  openTarget = async () => {
    target = await openWhole(worker, {
      docId: 'd2',
      language: 'php',
      workspaceId: 'ws-a',
      text: yText,
      panel: 'panel-2',
    });
  };
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: pathToFileURL(docs['a/Y.php']).href,
      range,
    }),
    { opened: true }
  );
  assert.equal(target.state, 'ready');
  assert.deepEqual(target.reveal, range);
});

test("a file in the document's own workspace opens there, even when a workspace inside it holds it too", async () => {
  const { worker, docs, opened } = await setup({
    files: { 'a/A.php': '<?php // ok\n', 'a/inner/B.php': '<?php // b\n' },
    rows: (dir) => [
      { id: 'ws-a', name: 'a', branch: 'main', path: join(dir, 'a'), hostId: 'local' },
      { id: 'ws-in', name: 'in', branch: 'feat', path: join(dir, 'a', 'inner'), hostId: 'local' },
    ],
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: status.session,
      uri: pathToFileURL(docs['a/inner/B.php']).href,
      range: { start: at(0, 0), end: at(0, 0) },
    }),
    { opened: true }
  );
  assert.deepEqual(opened, [{ workspaceId: 'ws-a', path: 'inner/B.php' }]);
});
