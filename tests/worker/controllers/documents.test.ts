import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { at, openWhole, setup } from '../../helpers/worker.ts';

test('a gap in versions asks for a resync', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const change = { range: { start: at(0, 0), end: at(0, 0) }, text: 'x' };
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 3,
      changes: [change],
      length: 13,
    }),
    { resync: true }
  );
});

test('a focused workspace missing from the cached list is looked up again', async () => {
  const text = '<?php // same in both\n';
  const fresh: boolean[] = [];
  const { worker, docs } = await setup({
    files: { 'a/A.php': text, 'b/A.php': text },
    list: (dir, options) => {
      fresh.push(options?.fresh === true);
      const a = { id: 'ws-a', name: 'a', branch: 'main', path: join(dir, 'a'), hostId: 'local' };
      const b = { id: 'ws-new', name: 'b', branch: 'feat', path: join(dir, 'b'), hostId: 'local' };
      return options?.fresh === true ? [a, b] : [a];
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-new',
    text,
  });
  assert.equal(status.state, 'ready');
  assert.equal(status.uri, pathToFileURL(docs['b/A.php']).href);
  assert.deepEqual(fresh, [false, true]);
});

test('a length mismatch asks for a resync', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const change = { range: { start: at(0, 0), end: at(0, 0) }, text: 'x' };
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 2,
      changes: [change],
      length: 14,
    }),
    { resync: true }
  );
});

test('a new worker session makes old documents detached', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.notEqual(status.session, 'an-older-session');
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd1',
      session: 'an-older-session',
      method: 'textDocument/hover',
      params: {},
    }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'unknown',
      session: status.session,
      method: 'textDocument/hover',
      params: {},
    }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.navigate', {
      docId: 'd1',
      session: 'an-older-session',
      uri: status.uri,
      range: { start: at(0, 0), end: at(0, 0) },
    }),
    { opened: false, reason: 'failed' }
  );
  const peek = await worker.request('phpantom.peek', {
    docId: 'd1',
    session: 'an-older-session',
    uris: [status.uri],
  });
  assert.deepEqual(peek.files, []);
});

test('a remote focused workspace is never attached', async () => {
  const { worker, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    rows: (dir) => [
      { id: 'ws-r', name: 'box', branch: 'main', path: '/srv/app', hostId: 'ssh:box' },
      { id: 'ws-a', name: 'a', branch: 'main', path: join(dir, 'a'), hostId: 'local' },
    ],
  });
  assert.deepEqual(
    await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-r',
      text: '<?php // ok\n',
    }),
    { state: 'remote', host: 'ssh:box' }
  );
  assert.equal(started.length, 0);
});

test('a file found nowhere is single-file', async () => {
  const { worker, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  assert.deepEqual(
    await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // nowhere at all\n',
    }),
    { state: 'single-file', reason: 'no-file' }
  );
  assert.equal(started.length, 0);
});

test('documents of one composer root share one server, and Blade and Twig open as blade and twig', async () => {
  const { worker, started } = await setup({
    files: {
      'a/A.php': '<?php // a\n',
      'a/B.php': '<?php // b\n',
      'a/v.blade.php': '<p>{{ $x }}</p>\n',
      'a/templates/card.html.twig': '<p>{{ sender }}</p>\n',
    },
  });
  const [one, two, three, four] = await Promise.all([
    openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text: '<?php // a\n' }),
    openWhole(worker, { docId: 'd2', language: 'php', workspaceId: 'ws-a', text: '<?php // b\n' }),
    openWhole(worker, {
      docId: 'd3',
      language: 'blade',
      workspaceId: 'ws-a',
      text: '<p>{{ $x }}</p>\n',
    }),
    openWhole(worker, {
      docId: 'd4',
      language: 'twig',
      workspaceId: 'ws-a',
      text: '<p>{{ sender }}</p>\n',
    }),
  ]);
  assert.deepEqual(
    [one.state, two.state, three.state, four.state],
    ['ready', 'ready', 'ready', 'ready']
  );
  assert.equal(started.length, 1);
  const opens = started[0].server.notified
    .filter((n) => n.method === 'textDocument/didOpen')
    .map((n) => [n.params.textDocument.uri, n.params.textDocument.languageId]);
  const expected = [
    [one.uri, 'php'],
    [two.uri, 'php'],
    [three.uri, 'blade'],
    [four.uri, 'twig'],
  ];
  // The default sort's order: each pair compared as its string, by UTF-16 code units.
  const byText = (left: string[], right: string[]): number => {
    const leftText = String(left);
    const rightText = String(right);
    if (leftText === rightText) return 0;
    return leftText < rightText ? -1 : 1;
  };
  opens.sort(byText);
  expected.sort(byText);
  assert.deepEqual(opens, expected);
});

test('a ping under a stale session or for an unknown document answers detached', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: 'an-older-session' }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'unknown', session: status.session }),
    { detached: true }
  );
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { ok: true }
  );
});

test('with no workspace id, the branch and name together pick the focused copy', async () => {
  const text = '<?php // same in both\n';
  const { worker, docs } = await setup({ files: { 'a/A.php': text, 'b/A.php': text } });
  const open = (docId: string, branch: string | null, displayName: string | null) =>
    worker.request('phpantom.open', {
      docId,
      language: 'php',
      workspaceId: null,
      branch,
      displayName,
      index: 0,
      chunk: text,
      last: true,
    });
  const status = await open('d1', 'feat', 'b');
  assert.equal(status.state, 'ready');
  assert.equal(status.uri, pathToFileURL(docs['b/A.php']).href);
  // A branch without a name is no context: both copies sit in one tier.
  assert.deepEqual(await open('d2', 'feat', null), { reason: 'ambiguous', state: 'single-file' });
  assert.deepEqual(await open('d3', null, null), { reason: 'ambiguous', state: 'single-file' });
});
