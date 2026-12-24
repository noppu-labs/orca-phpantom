import { assert, test } from 'orca/testing';

import { gate } from '../../helpers/gate.ts';
import { openPhp, setup } from '../../helpers/worker.ts';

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
  const open = () => openPhp(worker, 'd1', '<?php // ok\n');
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

test('a lookup begun before a settings change is not the one shown', async () => {
  const lookup = gate();
  const hold = gate();
  const { worker, app, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => {
      lookup.open();
      await hold.opened();
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
  });
  const opening = openPhp(worker, 'd1', '<?php // ok\n');
  await lookup.opened();
  app.binary.forget();
  hold.open();
  const status = await opening;
  assert.equal(status.state, 'ready');
  assert.ok(!logs.some((line) => line.includes('Using PHPantom')));
  assert.ok(!app.commands.status().includes('1.1.0'));
});
