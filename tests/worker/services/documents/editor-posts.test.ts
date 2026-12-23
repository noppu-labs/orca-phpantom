import { mock } from 'node:test';

import { assert, test } from 'orca/testing';

import { EditorPosts } from '../../../../src/services/documents/editor-posts.ts';
import { Outbox } from '../../../../src/services/outbox.ts';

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
