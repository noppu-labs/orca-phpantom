import { assert, test } from 'orca/testing';

import type { AttachedDocument } from '../../../../src/services/documents/attached-document.ts';
import type { Attachments } from '../../../../src/services/documents/attachments.ts';
import { DocumentLanes } from '../../../../src/services/documents/lanes.ts';
import { Leases } from '../../../../src/services/documents/leases.ts';
import type { DocumentRegistry } from '../../../../src/services/documents/registry.ts';
import {
  at,
  insert,
  openPhp,
  sendChunk,
  serverText,
  setup,
  sleep,
  until,
} from '../../../helpers/worker.ts';

test('after dispose, a sweep releases nothing', async () => {
  const doc = { docId: 'd1', lastSeen: 0 } as unknown as AttachedDocument;
  const registry = {
    all: () => [doc],
    get: (docId: string) => (docId === 'd1' ? doc : undefined),
  } as unknown as DocumentRegistry;
  const released: string[] = [];
  const attachments = {
    expire: (expiredDoc: AttachedDocument) => {
      released.push(expiredDoc.docId);
    },
  } as unknown as Attachments;
  const leases = new Leases({
    attachments,
    lanes: new DocumentLanes(),
    leaseMs: 150,
    log: () => undefined,
    now: () => 1000,
    registry,
    sweepMs: 1e9,
  });
  leases.dispose();
  await leases.sweep();
  assert.deepEqual(released, []);
});

test('a document that stops pinging is released after the lease', async () => {
  const { worker, started, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 20,
    idleMs: 50,
  });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { ok: true }
  );
  const { server } = started[0];
  await until(() => server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(
    server.notified.find((n) => n.method === 'textDocument/didClose')!.params.textDocument.uri,
    status.uri
  );
  // It was the server's only document, so the server goes idle and stops.
  await until(() => !server.alive);
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { detached: true }
  );
  assert.ok(
    logs.some((line) => line.includes('Released')),
    logs.join('\n')
  );
});

test('a document that keeps pinging is kept', async () => {
  // Why a driven clock: real sleeps against a 150 ms lease failed whenever the machine stalled a ping for longer.
  let clock = 1_000_000;
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  for (let i = 0; i < 15; i++) {
    clock += 100;
    await app.leases.sweep();
    assert.deepEqual(
      await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
      { ok: true }
    );
  }
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(started[0].server.alive, true);
});

test('changes and requests renew the lease as pings do', async () => {
  // Why a driven clock: see 'a document that keeps pinging is kept'.
  let clock = 1_000_000;
  const { worker, app, started } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  let length = 12;
  for (let version = 2; version < 10; version++) {
    clock += 100;
    await app.leases.sweep();
    length += 1;
    assert.deepEqual(
      await worker.request('phpantom.change', {
        docId: 'd1',
        session: status.session,
        version,
        changes: [insert(0, 'x')],
        length,
      }),
      { ok: true }
    );
    clock += 100;
    await app.leases.sweep();
    assert.deepEqual(
      await worker.request('phpantom.request', {
        docId: 'd1',
        session: status.session,
        method: 'textDocument/hover',
        params: { position: at(0, 0) },
      }),
      { result: { contents: { kind: 'markdown', value: `len=${length}` } } }
    );
  }
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
});

test('two holders on one file: the one that expires leaves the file open for the other', async () => {
  const text = '<?php // ok\n';
  const { worker, app, started } = await setup({
    files: { 'a/A.php': text },
    leaseMs: 150,
    sweepMs: 20,
  });
  const one = await openPhp(worker, 'd1', text);
  const two = await openPhp(worker, 'd2', text, { panel: 'panel-2' });
  assert.equal(one.uri, two.uri);
  assert.match(app.commands.status(), /2 open document\(s\)/u);
  // `d2` edits, so PHPantom holds d2's text when d1 leaves.
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd2',
      session: two.session,
      version: 2,
      changes: [insert(0, 'Z')],
      length: 13,
    }),
    { ok: true }
  );
  // Only d2 renews its lease.
  const deadline = Date.now() + 4000;
  while (!app.commands.status().includes('1 open document(s)')) {
    assert.ok(Date.now() < deadline, 'd1 was never released');
    await sleep(30);
    assert.deepEqual(await worker.request('phpantom.ping', { docId: 'd2', session: two.session }), {
      ok: true,
    });
  }
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'd1', session: one.session }), {
    detached: true,
  });
  assert.ok(!started[0].server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(await serverText(started), 'Z<?php // ok\n');
  assert.equal(started[0].server.alive, true);
});

/** Frames f1, f2 and f3 on one file, opened in that order; f2 typed an X before f3 opened with it. */
async function threeHolders() {
  let clock = 1_000_000;
  // Lines enough for a frame with unsaved edits to be placed by likeness.
  const saved = '<?php\nclass A {\n  function f() {}\n}\n';
  const { worker, app, started } = await setup({
    files: { 'a/A.php': saved, 'a/composer.json': '{}' },
    leaseMs: 60_000,
    sweepMs: 1e9,
    now: () => clock,
  });
  const f1 = await openPhp(worker, 'f1', saved);
  clock += 10_000;
  await openPhp(worker, 'f2', saved, { panel: 'panel-2' });
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f2',
      session: f1.session,
      version: 2,
      changes: [insert(0, 'X')],
      length: saved.length + 1,
    }),
    { ok: true }
  );
  clock += 20_000;
  await openPhp(worker, 'f3', `X${saved}`, { panel: 'panel-3' });
  return {
    app,
    saved,
    started,
    /** Types a Y in f3, which says its text is then `length` long. */
    typeInLast: (length: number) =>
      worker.request('phpantom.change', {
        docId: 'f3',
        session: f1.session,
        version: 2,
        changes: [insert(0, 'Y')],
        length,
      }),
    /** Sweeps with f1 last seen 61 s ago, f2 51 s and f3 31 s: only f1 is past its lease. */
    sweepFirst: async () => {
      clock += 31_000;
      await app.leases.sweep();
    },
  };
}

test("three holders: the first expiring hands PHPantom the most recently seen text, not a dead frame's", async () => {
  // Orca mounts a new frame (docId) on each tab show; the old ones go quiet and hold the file until their lease ends.
  const { app, saved, started, typeInLast, sweepFirst } = await threeHolders();
  assert.deepEqual(await typeInLast(saved.length + 2), { ok: true });
  assert.equal(await serverText(started), `YX${saved}`);
  await sweepFirst();
  assert.match(app.commands.status(), /2 open document\(s\)/u);
  assert.equal(await serverText(started), `YX${saved}`);
});

test('a departing holder skips a holder waiting for its resync', async () => {
  const { app, saved, started, typeInLast, sweepFirst } = await threeHolders();
  // `f3`'s copy breaks (a wrong length) just before f1 leaves: its mirror is not the editor's text.
  assert.deepEqual(await typeInLast(99), { resync: true });
  await sweepFirst();
  assert.match(app.commands.status(), /2 open document\(s\)/u);
  assert.equal(await serverText(started), `X${saved}`);
});

test('a sweep that fires late (the computer slept) releases nothing; the next one on time does', async () => {
  let clock = 1_000_000;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // a\n', 'a/B.php': '<?php // b\n' },
    leaseMs: 180_000,
    sweepMs: 60_000,
    now: () => clock,
  });
  const a = await openPhp(worker, 'da', '<?php // a\n');
  await openPhp(worker, 'db', '<?php // b\n', { panel: 'panel-2' });
  clock += 60_000;
  await app.leases.sweep();
  // An hour asleep: no editor could ping meanwhile, so the lease says nothing about them.
  clock += 3_600_000;
  await app.leases.sweep();
  assert.match(app.commands.status(), /2 open document\(s\)/u);
  // Awake again: da's editor pings, db's never does.
  clock += 10_000;
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'da', session: a.session }), {
    ok: true,
  });
  clock += 50_000;
  await app.leases.sweep();
  assert.match(app.commands.status(), /1 open document\(s\)/u);
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'da', session: a.session }), {
    ok: true,
  });
  assert.deepEqual(await worker.request('phpantom.ping', { docId: 'db', session: a.session }), {
    detached: true,
  });
});

test('a ping that arrives as the sweep runs keeps the document', async () => {
  let clock = 1_000_000;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  const status = await openPhp(worker, 'd1', '<?php // ok\n');
  clock += 1000;
  const swept = app.leases.sweep();
  const ping = worker.request('phpantom.ping', { docId: 'd1', session: status.session });
  assert.deepEqual(await ping, { ok: true });
  await swept;
  assert.deepEqual(
    await worker.request('phpantom.ping', { docId: 'd1', session: status.session }),
    { ok: true }
  );
});

test('each chunk of an open renews the lease', async () => {
  let clock = 1_000_000;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  clock += 100;
  assert.deepEqual(await sendChunk(worker, 'd1', { index: 0, chunk: 'x', last: false }), {
    state: 'pending',
  });
  clock += 100;
  await app.leases.sweep();
  assert.match(app.commands.status(), /1 open document\(s\)/u);
});

test('without a setting, a document outlives several missed pings and is released in the end', async () => {
  let clock = 1_000_000;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    now: () => clock,
    sweepMs: 1e9,
  });
  await openPhp(worker, 'd1', '<?php // ok\n');
  // The editor pings every 20 s.
  clock += 100_000;
  await app.leases.sweep();
  assert.match(app.commands.status(), /1 open document\(s\)/u);
  clock += 100_000;
  await app.leases.sweep();
  assert.match(app.commands.status(), /0 open document\(s\)/u);
});
