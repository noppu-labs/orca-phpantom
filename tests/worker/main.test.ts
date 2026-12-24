import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

import { assert, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing';

// oxlint-disable-next-line import/no-namespace -- mountWorker takes the worker module's namespace, as Orca loads it
import * as main from '../../src/main.ts';
import { until } from '../helpers/worker.ts';

const openInput = (docId: string, chunk: string, workspaceId: string | null) => ({
  branch: null,
  chunk,
  displayName: null,
  docId,
  index: 0,
  language: 'php' as const,
  last: true,
  workspaceId,
});
const openFile = async (
  worker: TestWorker,
  docId: string,
  chunk: string,
  workspaceId: string | null
) => worker.request('phpantom.open', openInput(docId, chunk, workspaceId));

test('registers every handler and sets the status bar', async () => {
  const worker = await mountWorker(main);
  try {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    assert.deepEqual(
      await worker.request('phpantom.open', {
        docId: 'd1',
        language: 'php',
        workspaceId: null,
        branch: null,
        displayName: null,
        index: 0,
        chunk: '<?php',
        last: false,
      }),
      { state: 'pending' }
    );
    assert.deepEqual(
      await worker.request('phpantom.change', {
        docId: 'd1',
        session: 'old',
        version: 2,
        changes: [],
        length: 5,
      }),
      { detached: true }
    );
    assert.deepEqual(
      await worker.request('phpantom.request', {
        docId: 'd1',
        session: 'old',
        method: 'textDocument/hover',
        params: {},
      }),
      { detached: true }
    );
    assert.deepEqual(
      await worker.request('phpantom.navigate', {
        docId: 'd1',
        session: 'old',
        uri: 'file:///x.php',
        range,
      }),
      { opened: false, reason: 'failed' }
    );
    assert.deepEqual(
      await worker.request('phpantom.peek', {
        docId: 'd1',
        session: 'old',
        uris: ['file:///x.php'],
      }),
      { files: [], omitted: 1 }
    );
    assert.deepEqual(await worker.request('phpantom.ping', { docId: 'd1', session: 'old' }), {
      detached: true,
    });
    for (const name of ['phpantom.gitBaseline', 'phpantom.gitBlame'] as const) {
      assert.deepEqual(
        await worker.request(name, { docId: 'd1', session: 'old', previous: null }),
        {
          detached: true,
        }
      );
    }
    assert.deepEqual(await worker.request('phpantom.close', { docId: 'd1' }), { ok: true });
    assert.ok(worker.host.callsOf('statusBar.update').length > 0);
    assert.equal(await worker.command('phpantom.status'), 'PHPantom: no PHP files open.');
    assert.equal(
      await worker.command('phpantom.restart'),
      'PHPantom: nothing was running; servers start again as PHP files open.'
    );
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker.deactivate();
  }
});

test('settings: a blank path is no path, and downloads are on unless turned off', () => {
  assert.deepEqual(main.readSettings({ phpantomPath: '   ' }), {
    allowDownload: true,
    phpantomPath: '',
  });
  assert.deepEqual(main.readSettings({ phpantomPath: ' /bin/x ', allowDownload: undefined }), {
    allowDownload: true,
    phpantomPath: '/bin/x',
  });
  assert.deepEqual(main.readSettings({ phpantomPath: 7, allowDownload: false }), {
    allowDownload: false,
    phpantomPath: '',
  });
  assert.deepEqual(main.readSettings({ allowDownload: 0 }), {
    allowDownload: true,
    phpantomPath: '',
  });
  assert.deepEqual(main.readSettings({ allowDownload: '' }), {
    allowDownload: true,
    phpantomPath: '',
  });
});

test('the workspace list is cached, and asked again only when the worker wants it fresh', async () => {
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } });
  const worker = await mountWorker(main, { host });
  try {
    const open = (docId: string) => openFile(worker, docId, '<?php', 'not-listed');
    assert.deepEqual(await open('d1'), { state: 'single-file', reason: 'no-file' });
    // The first open fills the cache, then asks fresh for the workspace it lacks.
    assert.equal(host.callsOf('workspace.list').length, 2);
    assert.deepEqual(await open('d2'), { state: 'single-file', reason: 'no-file' });
    // The second takes the cached list, and asks fresh once more.
    assert.equal(host.callsOf('workspace.list').length, 3);
  } finally {
    await worker.deactivate();
  }
});

test('the workspace list is asked again after ten seconds, and at once after a failure', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let broken = false;
  const host = mockHost({
    results: {
      'workspace.list': () => {
        if (broken) {
          throw hostError('unavailable', 'not now');
        }
        return { workspaces: [], truncated: false };
      },
    },
  });
  const worker = await mountWorker(main, { host });
  try {
    const open = () => openFile(worker, 'd1', '<?php', null);
    const lists = () => host.callsOf('workspace.list').length;
    await open();
    await open();
    assert.equal(lists(), 1);
    mock.timers.tick(10_001);
    broken = true;
    await assert.rejects(open(), /not now/u);
    assert.equal(lists(), 2);
    broken = false;
    assert.deepEqual(await open(), { state: 'single-file', reason: 'no-file' });
    assert.equal(lists(), 3);
  } finally {
    await worker.deactivate();
    mock.timers.reset();
  }
});

// Why not on Windows: the stand-in for PHPantom is a shell script.
if (process.platform !== 'win32') {
  test('the worker Orca runs opens a file, cancels a request, hears a setting change, and stops PHPantom', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-main-')));
    const binary = join(dir, 'phpantom_lsp');
    const pids = join(dir, 'pids');
    const fake = fileURLToPath(new URL('../fixtures/fake-server.mjs', import.meta.url));
    writeFileSync(
      binary,
      `#!/bin/sh
if [ "$1" = --version ]; then echo 'phpantom_lsp 1.1.0'; exit 0; fi
echo $$ >> '${pids}'
exec '${process.execPath}' '${fake}'
`,
      { mode: 0o755 }
    );
    mkdirSync(join(dir, 'a'));
    writeFileSync(join(dir, 'a', 'A.php'), '<?php BAD\n');
    const row = {
      kind: 'folder',
      branch: 'main',
      hostId: 'local',
      id: 'ws-a',
      name: 'a',
      path: join(dir, 'a'),
    };
    const host = mockHost({
      results: { 'workspace.list': { truncated: false, workspaces: [row] } },
      settings: { allowDownload: false, phpantomPath: join(dir, 'missing') },
    });
    // Orca's own `orca`, kept to change a setting and to call a handler with a signal.
    let orca: any;
    const handlers = new Map<string, (input: any, context: any) => Promise<any>>();
    const worker = await mountWorker(
      {
        ...main,
        default: async (given) => {
          orca = given;
          await main.default({
            ...given,
            panels: {
              ...given.panels,
              handle: (name: any, handler: any) => {
                handlers.set(name, handler);
                return given.panels.handle(name, handler);
              },
            },
          });
        },
      },
      { host }
    );
    const running = () =>
      (existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n') : [])
        .map(Number)
        .filter((pid) => {
          try {
            return process.kill(pid, 0);
          } catch {
            return false;
          }
        });
    const status = async () => String(await worker.command('phpantom.status'));
    try {
      const failed: any = await openFile(worker, 'd1', '<?php BAD\n', 'ws-a');
      assert.equal(failed.state, 'error');
      assert.match(await status(), /PHPantom error/u);

      await orca.settings.set('phpantomPath', binary);
      assert.equal(await status(), 'PHPantom: no PHP files open.');

      const context = { panel: { id: 'frame-7' }, signal: new AbortController().signal };
      const opened = await handlers.get('phpantom.open')!(
        openInput('d1', '<?php BAD\n', 'ws-a'),
        context
      );
      assert.equal(opened.state, 'ready');
      assert.equal(running().length, 1);
      await until(() => worker.posts.some(({ event }) => event === 'phpantom.diagnostics'));
      assert.equal(
        worker.posts.find(({ event }) => event === 'phpantom.diagnostics')?.panel,
        'frame-7'
      );

      const hover = {
        docId: 'd1',
        method: 'textDocument/hover',
        params: { position: { character: 0, line: 0 } },
        session: opened.session,
      };
      const ask = handlers.get('phpantom.request')!;
      assert.ok('result' in (await ask(hover, context)));
      assert.ok('error' in (await ask(hover, { ...context, signal: AbortSignal.abort() })));

      await worker.deactivate();
      assert.deepEqual(running(), []);
    } finally {
      await worker.deactivate();
      for (const pid of running()) {
        process.kill(pid, 'SIGKILL');
      }
      rmSync(dir, { force: true, recursive: true });
    }
  });
}
