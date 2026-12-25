import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { openPhp, setup, sleep, until } from '../../helpers/worker.ts';

test('the status command names a resolver failure, and an empty failure message is no error', async () => {
  const failing = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: 'no phpantom_lsp here' }),
  });
  await openPhp(failing.worker, 'd1', '<?php // ok\n');
  assert.equal(failing.app.commands.status(), 'PHPantom error: no phpantom_lsp here');

  const silent = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: '' }),
  });
  assert.deepEqual(await openPhp(silent.worker, 'd1', '<?php // ok\n'), {
    state: 'error',
    message: '',
  });
  assert.equal(silent.app.commands.status(), 'PHPantom: no PHP files open.');
  await sleep(1100);
  assert.notEqual(silent.statuses.at(-1)?.icon, 'error');
  silent.app.binary.forget();
  assert.equal(silent.app.commands.status(), 'PHPantom: no PHP files open.');
});

test('the status command shows a progress message only when there is one', async () => {
  const { worker, app, started } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  await openPhp(worker, 'd1', '<?php // ok\n');
  started[0].events.progress({ phase: 'indexing', percent: 40, message: '' });
  assert.match(app.commands.status(), /: indexing 40%, 1 open document\(s\)/u);
  started[0].events.progress({ phase: 'indexing', percent: 40 });
  assert.match(app.commands.status(), /: indexing 40%, 1 open document\(s\)/u);
  started[0].events.progress({ phase: 'indexing', percent: 40, message: 'files' });
  assert.match(app.commands.status(), /: indexing 40% \(files\), 1 open document\(s\)/u);
});

test('the status command names the binary, each server and each open document', async () => {
  const { worker, app, dir, docs } = await setup({
    files: { 'a/A.php': '<?php // BAD\n', 'b/B.php': '<?php // b\n' },
  });
  assert.equal(app.commands.status(), 'PHPantom: no PHP files open.');
  await openPhp(worker, 'd1', '<?php // BAD\n');
  await openPhp(worker, 'd2', '<?php // b\n', { workspaceId: 'ws-b', panel: 'panel-2' });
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
