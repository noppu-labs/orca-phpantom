import { assert, test } from 'orca/testing';

import type { AttachedDocument } from '../../../../src/services/documents/attached-document.ts';
import type { Attachments } from '../../../../src/services/documents/attachments.ts';
import { DocumentLanes } from '../../../../src/services/documents/lanes.ts';
import { Leases } from '../../../../src/services/documents/leases.ts';
import type { DocumentRegistry } from '../../../../src/services/documents/registry.ts';
import {
  at,
  diagnosticsFor,
  insert,
  openWhole,
  remove,
  serverText,
  setup,
  sleep,
  twoHolders,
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

test('two documents on one file share it: one didOpen, no didClose while one remains', async () => {
  const { worker, started, posts, one, two, change, text } = await twoHolders();
  const { server } = started[0];
  const sent = () => server.notified.filter((n) => n.method.startsWith('textDocument/'));
  // The second holder brings the same text, so PHPantom is told nothing new.
  assert.deepEqual(
    sent().map((n) => n.method),
    ['textDocument/didOpen']
  );

  // Synced tabs: both send the same edit; PHPantom applies it once.
  assert.deepEqual(await change('d1', 2, [insert(5, 'X')], 13), { ok: true });
  assert.deepEqual(await change('d2', 2, [insert(5, 'X')], 13), { ok: true });
  assert.equal(await text(), '<?phpX // ok\n');
  const versions = sent().map((n) => n.params.textDocument.version);
  const ascending = [...versions];
  ascending.sort((a, b) => a - b);
  assert.deepEqual(versions, ascending);

  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
  assert.ok(!server.notified.some((n) => n.method === 'textDocument/didClose'));
  assert.equal(await text(), '<?phpX // ok\n');

  assert.deepEqual(await change('d2', 3, [insert(0, 'BAD ')], 17), { ok: true });
  await until(() => diagnosticsFor(posts, 'd2').some((p) => p.payload.diagnostics.length === 1));
  assert.equal(diagnosticsFor(posts, 'd2').at(-1)!.panel, 'panel-2');
  assert.deepEqual(
    await worker.request('phpantom.request', {
      docId: 'd2',
      session: two.session,
      method: 'textDocument/hover',
      params: { position: at(0, 0) },
    }),
    { result: { contents: { kind: 'markdown', value: 'len=17' } } }
  );
  assert.equal(await text(), 'BAD <?phpX // ok\n');
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'd2' }), { ok: true });
  assert.equal(server.notified.filter((n) => n.method === 'textDocument/didClose').length, 1);
  assert.equal(one.uri, two.uri);
});

test('shared file (a): the same edit from both tabs is applied once', async () => {
  const { change, text } = await twoHolders();
  await change('d1', 2, [insert(5, 'X')], 13);
  await change('d2', 2, [insert(5, 'X')], 13);
  assert.equal(await text(), '<?phpX // ok\n');
});

test('shared file (b): tabs that drift apart leave PHPantom on the last sender', async () => {
  const { change, text } = await twoHolders();
  await change('d1', 2, [insert(5, 'X')], 13);
  await change('d2', 2, [insert(5, 'X')], 13);
  // `d2`: '<?phpX // ok\n' minus 6 characters.
  assert.deepEqual(await change('d2', 3, [remove(5, 11)], 7), { ok: true });
  assert.equal(await text(), '<?phpk\n');
  // `d1` never saw that delete; its own edit must not land on d2's text.
  assert.deepEqual(await change('d1', 3, [insert(0, 'Y')], 14), { ok: true });
  assert.equal(await text(), 'Y<?phpX // ok\n');
  assert.deepEqual(await change('d2', 4, [insert(0, 'Z')], 8), { ok: true });
  assert.equal(await text(), 'Z<?phpk\n');
});

test('shared file (c): a tab joining with the saved text does not strand the edited one', async () => {
  const saved = '<?php // ok\n';
  const harness = await setup({ files: { 'a/A.php': saved } });
  const one = await openWhole(harness.worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
  });
  const change = (docId: string, version: number, changes: unknown[], length: number) =>
    harness.worker.request('phpantom.change', {
      docId,
      session: one.session,
      version,
      changes,
      length,
    });
  await change('d1', 2, [insert(5, 'abcd')], 16);
  assert.equal(await serverText(harness.started), '<?phpabcd // ok\n');
  const two = await openWhole(harness.worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
    panel: 'panel-2',
  });
  assert.equal(two.uri, one.uri);
  assert.equal(await serverText(harness.started), saved);
  assert.deepEqual(await change('d1', 3, [insert(0, 'Q')], 17), { ok: true });
  assert.equal(await serverText(harness.started), 'Q<?phpabcd // ok\n');
});

test('a document that stops pinging is released after the lease', async () => {
  const { worker, started, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 20,
    idleMs: 50,
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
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
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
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
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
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
  const one = await openWhole(worker, { docId: 'd1', language: 'php', workspaceId: 'ws-a', text });
  const two = await openWhole(worker, {
    docId: 'd2',
    language: 'php',
    workspaceId: 'ws-a',
    text,
    panel: 'panel-2',
  });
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

test("three holders: the first expiring hands PHPantom the most recently seen text, not a dead frame's", async () => {
  // Orca mounts a new frame (docId) on each tab show; the old ones go quiet and hold the file until their lease ends.
  let clock = 1_000_000;
  // Lines enough for a frame with unsaved edits to be placed by likeness.
  const saved = '<?php\nclass A {\n  function f() {}\n}\n';
  const { worker, app, started } = await setup({
    files: { 'a/A.php': saved, 'a/composer.json': '{}' },
    leaseMs: 60_000,
    sweepMs: 1e9,
    now: () => clock,
  });
  const f1 = await openWhole(worker, {
    docId: 'f1',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
  });
  clock += 10_000;
  await openWhole(worker, {
    docId: 'f2',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
    panel: 'panel-2',
  });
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
  await openWhole(worker, {
    docId: 'f3',
    language: 'php',
    workspaceId: 'ws-a',
    text: `X${saved}`,
    panel: 'panel-3',
  });
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f3',
      session: f1.session,
      version: 2,
      changes: [insert(0, 'Y')],
      length: saved.length + 2,
    }),
    { ok: true }
  );
  assert.equal(await serverText(started), `YX${saved}`);
  // `f1` last seen 61 s ago, f2 51 s, f3 31 s: only f1 is past its lease.
  clock += 31_000;
  await app.leases.sweep();
  assert.match(app.commands.status(), /2 open document\(s\)/u);
  assert.equal(await serverText(started), `YX${saved}`);
});

test('a departing holder skips a holder waiting for its resync', async () => {
  let clock = 1_000_000;
  // Lines enough for a frame with unsaved edits to be placed by likeness.
  const saved = '<?php\nclass A {\n  function f() {}\n}\n';
  const { worker, app, started } = await setup({
    files: { 'a/A.php': saved, 'a/composer.json': '{}' },
    leaseMs: 60_000,
    sweepMs: 1e9,
    now: () => clock,
  });
  const f1 = await openWhole(worker, {
    docId: 'f1',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
  });
  clock += 10_000;
  await openWhole(worker, {
    docId: 'f2',
    language: 'php',
    workspaceId: 'ws-a',
    text: saved,
    panel: 'panel-2',
  });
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
  await openWhole(worker, {
    docId: 'f3',
    language: 'php',
    workspaceId: 'ws-a',
    text: `X${saved}`,
    panel: 'panel-3',
  });
  // `f3`'s copy breaks (a wrong length) just before f1 leaves: its mirror is not the editor's text.
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f3',
      session: f1.session,
      version: 2,
      changes: [insert(0, 'Y')],
      length: 99,
    }),
    { resync: true }
  );
  clock += 31_000;
  await app.leases.sweep();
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
  const a = await openWhole(worker, {
    docId: 'da',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // a\n',
  });
  await openWhole(worker, {
    docId: 'db',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // b\n',
    panel: 'panel-2',
  });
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

test('a departing holder sends nothing when every other holder waits for its resync', async () => {
  const text = '<?php // ok\n';
  const { worker, started } = await setup({ files: { 'a/A.php': text } });
  const first = await openWhole(worker, {
    docId: 'f1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  await openWhole(worker, {
    docId: 'f2',
    language: 'php',
    workspaceId: 'ws-a',
    text,
    panel: 'panel-2',
  });
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'f2',
      session: first.session,
      version: 2,
      changes: [insert(0, 'Y')],
      length: 99,
    }),
    { resync: true }
  );
  const changes = () =>
    started[0].server.notified.filter((n) => n.method === 'textDocument/didChange').length;
  const before = changes();
  assert.deepEqual(await worker.request('phpantom.close', { docId: 'f1' }), { ok: true });
  assert.equal(changes(), before);
});

test('a ping that arrives as the sweep runs keeps the document', async () => {
  let clock = 1_000_000;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    leaseMs: 150,
    sweepMs: 1e9,
    now: () => clock,
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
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
  await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  clock += 100;
  assert.deepEqual(
    await worker.request('phpantom.open', {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      branch: null,
      displayName: null,
      index: 0,
      chunk: 'x',
      last: false,
    }),
    { state: 'pending' }
  );
  clock += 100;
  await app.leases.sweep();
  assert.match(app.commands.status(), /1 open document\(s\)/u);
});
