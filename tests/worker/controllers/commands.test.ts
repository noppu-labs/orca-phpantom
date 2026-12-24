import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { openWhole, setup, sleep, until } from '../../helpers/worker.ts';

function deferred(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, promise };
}

test('a failed binary lookup is kept for two minutes, and forgotten when the settings change', async () => {
  let clock = 1_000_000;
  let lookups = 0;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    now: () => clock,
    resolve: async () => {
      lookups += 1;
      return { ok: false, message: 'the download failed' };
    },
  });
  const open = () =>
    openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text: '<?php // ok\n' });
  assert.deepEqual(await open(), { state: 'error', message: 'the download failed' });
  // Tabs retry on showing and on typing: none of that downloads again.
  assert.deepEqual(await open(), { state: 'error', message: 'the download failed' });
  clock += 119_000;
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 1);
  clock += 2000;
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 2);
  app.binary.forget();
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 3);
  await app.commands.restart();
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 4);
});

test('the status command names a resolver failure, and an empty failure message is no error', async () => {
  const failing = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: 'no phpantom_lsp here' }),
  });
  await openWhole(failing.worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.equal(failing.app.commands.status(), 'PHPantom error: no phpantom_lsp here');

  const silent = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: '' }),
  });
  assert.deepEqual(
    await openWhole(silent.worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // ok\n',
    }),
    { state: 'error', message: '' }
  );
  assert.equal(silent.app.commands.status(), 'PHPantom: no PHP files open.');
  await sleep(1100);
  assert.notEqual(silent.statuses.at(-1)?.icon, 'error');
  silent.app.binary.forget();
  assert.equal(silent.app.commands.status(), 'PHPantom: no PHP files open.');
});

test('the status command shows a progress message only when there is one', async () => {
  const { worker, app, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  started[0].events.progress({ phase: 'indexing', percent: 40, message: '' });
  assert.match(app.commands.status(), /: indexing 40%, 1 open document\(s\)/u);
  started[0].events.progress({ phase: 'indexing', percent: 40 });
  assert.match(app.commands.status(), /: indexing 40%, 1 open document\(s\)/u);
  started[0].events.progress({ phase: 'indexing', percent: 40, message: 'files' });
  assert.match(app.commands.status(), /: indexing 40% \(files\), 1 open document\(s\)/u);
});

test('a lookup begun before a settings change is not the one shown', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, app, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => {
      lookup.open();
      await gate.promise;
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
  });
  const opening = openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await lookup.promise;
  app.binary.forget();
  gate.open();
  const status = await opening;
  assert.equal(status.state, 'ready');
  assert.ok(!logs.some((line) => line.includes('Using PHPantom')));
  assert.ok(!app.commands.status().includes('1.1.0'));
});

test('the status command names the binary, each server and each open document', async () => {
  const { worker, app, dir, docs } = await setup({
    files: { 'a/A.php': '<?php // BAD\n', 'b/B.php': '<?php // b\n' },
  });
  assert.equal(app.commands.status(), 'PHPantom: no PHP files open.');
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // BAD\n',
  });
  await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-b',
    text: '<?php // b\n',
    panel: 'panel-2',
  });
  await until(() => app.commands.status().includes(' 1 diagnostic(s)'));
  assert.equal(
    app.commands.status(),
    [
      'PHPantom 1.1.0 (from PATH): phpantom_lsp',
      `${join(dir, 'a')}: ready, 1 open document(s)`,
      `  ${docs['a/A.php']}: 1 diagnostic(s)`,
      `${join(dir, 'b')}: ready, 1 open document(s)`,
      `  ${docs['b/B.php']}: 0 diagnostic(s)`,
    ].join('\n')
  );
});
