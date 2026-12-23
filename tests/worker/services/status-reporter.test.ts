import { mock } from 'node:test';

import { assert, test } from 'orca/testing';

import { StatusReporter, type StatusSnapshot } from '../../../src/services/status-reporter.ts';
import type { StatusBarUpdate } from '../../../src/services/status.ts';
import { openWhole, setup, sleep, until } from '../../helpers/worker.ts';

function deferred(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, promise };
}

/** A reporter over one starting server; `show` changes what it reads next. */
function startingReporter() {
  const sent: StatusBarUpdate[] = [];
  let snapshot: StatusSnapshot = {
    downloading: false,
    error: null,
    resolved: null,
    servers: [{ phase: 'starting' }],
  };
  const reporter = new StatusReporter({
    log: () => undefined,
    send: (update) => {
      sent.push(update);
    },
    snapshot: () => snapshot,
  });
  const show = (change: Partial<StatusSnapshot>) => {
    snapshot = { ...snapshot, ...change };
  };
  return { reporter, sent, show };
}

test('the first update goes out at once, the next when the second ends', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { reporter, sent, show } = startingReporter();
    reporter.update();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].icon, 'refresh');
    show({ servers: [{ phase: 'ready' }] });
    reporter.update();
    show({ resolved: { source: 'path', version: '1.1.0' } });
    reporter.update();
    assert.equal(sent.length, 1);
    mock.timers.tick(1000);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].icon, 'check');
    assert.match(sent[1].tooltip, /1\.1\.0/u);
  } finally {
    mock.timers.reset();
  }
});

test('after dispose nothing is sent, waiting updates included', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { reporter, sent, show } = startingReporter();
    reporter.update();
    assert.equal(sent.length, 1);
    show({ servers: [{ phase: 'ready' }] });
    reporter.update();
    reporter.dispose();
    mock.timers.tick(1000);
    reporter.update();
    assert.equal(sent.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test('a send that throws is logged', () => {
  const logs: string[] = [];
  const reporter = new StatusReporter({
    log: (message) => {
      logs.push(message);
    },
    send: () => {
      throw new Error('refused');
    },
    snapshot: () => ({
      downloading: false,
      error: null,
      resolved: null,
      servers: [{ phase: 'starting' }],
    }),
  });
  reporter.update();
  assert.equal(logs.length, 1);
  assert.match(logs[0], /refused/u);
});

test('reports the status bar at most once a second, ending on the latest state', async () => {
  const { worker, statuses } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await sleep(1200);
  assert.ok(statuses.length > 0 && statuses.length <= 3, `saw ${statuses.length} updates`);
  assert.equal(statuses.at(-1)?.icon, 'check');
  assert.match(statuses.at(-1)!.tooltip, /1\.1\.0/u);
});

test('a resolver failure answers error and shows it in the status bar', async () => {
  const { worker, started, statuses } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => ({ ok: false, message: 'no phpantom_lsp here' }),
  });
  assert.deepEqual(
    await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // ok\n',
    }),
    { state: 'error', message: 'no phpantom_lsp here' }
  );
  assert.equal(started.length, 0);
  await until(() => statuses.at(-1)?.icon === 'error', 2500);
  assert.match(statuses.at(-1)!.tooltip, /no phpantom_lsp here/u);
});

test('a download shows in the status bar while it runs', async () => {
  const lookup = deferred();
  const gate = deferred();
  const { worker, statuses } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async (options) => {
      options.onDownload?.();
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
  let downloading = statuses.some((status) => status.icon === 'download');
  const deadline = Date.now() + 4000;
  while (!downloading && Date.now() < deadline) {
    await sleep(10);
    downloading = statuses.some((status) => status.icon === 'download');
  }
  gate.open();
  const status = await opening;
  assert.equal(status.state, 'ready');
  assert.equal(downloading, true);
});

test('the same status is sent once', async () => {
  const { worker, statuses, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
  });
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  await until(() => statuses.length > 0);
  await sleep(1100);
  started[0].events.progress({ phase: 'ready' });
  await sleep(1100);
  started[0].events.progress({ phase: 'ready' });
  await sleep(50);
  for (let index = 1; index < statuses.length; index++) {
    assert.notDeepEqual(statuses[index], statuses[index - 1]);
  }
});
