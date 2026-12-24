import { mock } from 'node:test';

import { assert, test } from 'orca/testing';

import { EditorPosts } from '../../../../src/services/documents/editor-posts.ts';
import { Outbox } from '../../../../src/services/outbox.ts';
import { openPhp, setup, sleep, until } from '../../../helpers/worker.ts';

test('a second refresh joins the one still queued', () => {
  const posts: { event: string; payload: unknown; panel: string }[] = [];
  const outbox = new Outbox(
    (event, payload, options) => {
      posts.push({ event, payload, panel: options.panel });
    },
    { delayMs: 10_000 }
  );
  const editor = new EditorPosts(outbox);
  editor.refresh('panel-1', 'codeLens');
  editor.refresh('panel-1', 'semanticTokens');
  assert.deepEqual(outbox.queued('refresh:panel-1'), { kinds: ['codeLens', 'semanticTokens'] });
  assert.deepEqual(posts, []);
  editor.dispose();
});

test('dropped diagnostics are never posted', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const posts: { event: string; payload: unknown; panel: string }[] = [];
    const outbox = new Outbox(
      (event, payload, options) => {
        posts.push({ event, payload, panel: options.panel });
      },
      { delayMs: 0 }
    );
    const editor = new EditorPosts(outbox);
    editor.diagnostics({ docId: 'd1', panel: 'panel-1' }, [{ message: 'stale' }]);
    editor.dropDiagnostics('d1');
    mock.timers.tick(10);
    assert.deepEqual(posts, []);
    editor.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('refreshes of several kinds go out as one post', async () => {
  const { worker, posts, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  await until(() => posts.some((p) => p.event === 'phpantom.refresh'));
  const before = posts.filter((p) => p.event === 'phpantom.refresh').length;
  started[0].events.refresh('codeLens');
  started[0].events.refresh('semanticTokens');
  await until(() => posts.filter((p) => p.event === 'phpantom.refresh').length > before);
  await sleep(250);
  const refreshes = posts.filter((p) => p.event === 'phpantom.refresh').slice(before);
  assert.equal(refreshes.length, 1);
  assert.deepEqual(refreshes[0].payload, { kinds: ['codeLens', 'semanticTokens'] });
});

test('two documents of one panel each get their status and their reveal', () => {
  const outbox = new Outbox(() => undefined, { delayMs: 10_000 });
  const editor = new EditorPosts(outbox);
  const range = { end: { character: 0, line: 0 }, start: { character: 0, line: 0 } };
  for (const docId of ['d1', 'd2']) {
    editor.status({ docId, panel: 'panel-1' }, { state: 'restarting' });
    editor.reveal({ docId, panel: 'panel-1' }, range);
  }
  for (const docId of ['d1', 'd2']) {
    assert.deepEqual(outbox.queued(`status:${docId}`), { docId, state: 'restarting' });
    assert.deepEqual(outbox.queued(`reveal:${docId}`), { docId, range });
  }
  editor.dispose();
});
