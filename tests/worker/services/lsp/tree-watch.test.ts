import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  watch as fsWatch,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import {
  followsInto,
  watchTree,
  type TreeEvent,
  type WatchFolder,
} from '../../../../src/services/lsp/tree-watch.ts';

/** A Composer project with src, node_modules, vendor and vendor/composer. */
function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-tree-')));
  for (const folder of ['src', 'node_modules/x', 'vendor/acme/lib', 'vendor/composer']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  writeFileSync(join(root, 'composer.json'), '{}');
  return root;
}

async function until(condition: () => boolean, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for the condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Starts a watch and collects the relative paths it reports. */
function collect(root: string, recursive: boolean, maxFolders?: number, watchFolder?: WatchFolder) {
  const seen: TreeEvent[] = [];
  const limits: string[] = [];
  const errors: Error[] = [];
  const watch = watchTree(root, {
    maxFolders,
    onError: (error) => errors.push(error),
    onEvent: (event) => seen.push(event),
    onLimit: (message) => limits.push(message),
    recursive,
    watchFolder,
  });
  const paths = () => new Set(seen.map((event) => event.relative));
  return { errors, limits, paths, seen, watch };
}

// A quiet period for checks that something was NOT reported; on a slow machine it can only weaken such a check.
const quiet = async (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));

// Why: on macOS libuv serves every folder watch from one FSEvents stream and restarts it whenever a watch is added or closed, losing what happens meanwhile. A test that drops a watched folder and then awaits the one report of that change has nothing to probe in between, so on macOS it can miss it; production uses this mode only on Linux, where CI runs these tests.
const STREAM_RESTARTS_LOSE_EVENTS = process.platform === 'darwin';

let probes = 0;
const PROBE_DEADLINE_MS = 100;
/** The folder watch walks the tree asynchronously and the native watch starts late, so there is no earlier moment to write at. */
async function waitUntilArmed(
  root: string,
  folder: string,
  paths: () => Set<string>
): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    probes += 1;
    const name = `probe-${probes}.tmp`;
    writeFileSync(join(root, folder, name), '');
    const relative = folder === '' ? name : `${folder}/${name}`;
    const probeDeadline = Date.now() + PROBE_DEADLINE_MS;
    while (Date.now() < probeDeadline) {
      if (paths().has(relative)) {
        // Why: on macOS the walk may still be adding watches, each restarting the shared stream (see STREAM_RESTARTS_LOSE_EVENTS).
        await new Promise((resolve) => setTimeout(resolve, 300));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw new Error(`the watch on '${folder}' never came up`);
}

test('followsInto follows the locator, and into vendor only as far as vendor/composer', () => {
  assert.equal(followsInto('', 'src', true), true);
  assert.equal(followsInto('', 'node_modules', true), false);
  assert.equal(followsInto('', '.git', true), false);
  assert.equal(followsInto('', 'vendor', true), true);
  assert.equal(followsInto('vendor', 'composer', true), true);
  assert.equal(followsInto('vendor', 'acme', false), false);
  assert.equal(followsInto('packages/lib', 'vendor', true), false);
  assert.equal(followsInto('resources/views', 'vendor', false), true);
});

for (const recursive of [false, true]) {
  const mode = recursive ? 'native recursive watch' : 'folder watch';

  test(`${mode}: reports files written in the project and in vendor/composer`, async () => {
    const root = project();
    const { paths, watch } = collect(root, recursive);
    try {
      await waitUntilArmed(root, 'src', paths);
      await waitUntilArmed(root, 'vendor/composer', paths);
      writeFileSync(join(root, 'src', 'A.php'), '<?php');
      writeFileSync(join(root, 'vendor', 'composer', 'installed.json'), '{}');
      await until(() => paths().has('src/A.php') && paths().has('vendor/composer/installed.json'));
    } finally {
      watch.close();
      rmSync(root, { force: true, recursive: true });
    }
  });
}

test('folder watch: never watches node_modules or the packages in vendor', async () => {
  const root = project();
  const { paths, watch } = collect(root, false);
  try {
    await waitUntilArmed(root, 'src', paths);
    // The walk reaches vendor/composer last; once it reports, no watch is still being added.
    await waitUntilArmed(root, 'vendor/composer', paths);
    writeFileSync(join(root, 'node_modules', 'x', 'a.php'), '<?php');
    writeFileSync(join(root, 'vendor', 'acme', 'lib', 'b.php'), '<?php');
    writeFileSync(join(root, 'src', 'C.php'), '<?php');
    await until(() => paths().has('src/C.php'));
    await quiet();
    assert.equal(paths().has('node_modules/x/a.php'), false);
    assert.equal(paths().has('vendor/acme/lib/b.php'), false);
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('folder watch: a new folder is watched, and the files already in it are reported', async () => {
  const root = project();
  const { paths, watch } = collect(root, false);
  try {
    await waitUntilArmed(root, '', paths);
    mkdirSync(join(root, 'app', 'Models'), { recursive: true });
    writeFileSync(join(root, 'app', 'Models', 'User.php'), '<?php');
    await until(() => paths().has('app/Models/User.php'));
    // User.php can come from the walk's listing of the new folder, before that folder's own watch is live.
    await waitUntilArmed(root, 'app/Models', paths);
    writeFileSync(join(root, 'app', 'Models', 'Post.php'), '<?php');
    await until(() => paths().has('app/Models/Post.php'));
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('folder watch: a removed folder is reported and stops being watched', async () => {
  if (STREAM_RESTARTS_LOSE_EVENTS) {
    return;
  }
  const root = project();
  const { paths, watch } = collect(root, false);
  try {
    await waitUntilArmed(root, 'src', paths);
    mkdirSync(join(root, 'src', 'tempest'));
    await waitUntilArmed(root, 'src/tempest', paths);
    rmSync(join(root, 'src'), { force: true, recursive: true });
    await until(() => paths().has('src'));
    await quiet();
    // A removed folder is reported by its parent, never by its own watch under its own name.
    assert.equal(paths().has('src/src'), false);
    assert.equal(paths().has('src/tempest/tempest'), false);
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

// Why: git checkout removes a folder whose files all differ and makes it again, quicker than the watch hears of it; on Linux the old watch then goes with the removed folder.
test('folder watch: a folder removed and made again at once is still watched', async () => {
  const root = project();
  mkdirSync(join(root, 'src', 'X'));
  const { paths, watch } = collect(root, false);
  try {
    await waitUntilArmed(root, 'src/X', paths);
    rmSync(join(root, 'src', 'X'), { recursive: true });
    mkdirSync(join(root, 'src', 'X'));
    // The new folder's watch comes up after the old one went; probing it is how the test knows.
    await waitUntilArmed(root, 'src/X', paths);
    writeFileSync(join(root, 'src', 'X', 'New.php'), '<?php');
    await until(() => paths().has('src/X/New.php'));
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('folder watch: a symlinked folder made after the start is not followed', async () => {
  // Why: making a symlink on Windows needs privileges, and Windows uses the native watch.
  if (process.platform === 'win32' || STREAM_RESTARTS_LOSE_EVENTS) {
    return;
  }
  const root = project();
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-outside-')));
  mkdirSync(join(outside, 'deep'));
  writeFileSync(join(outside, 'deep', 'Existing.php'), '<?php');
  mkdirSync(join(root, 'src', 'X'));
  const { paths, watch } = collect(root, false);
  try {
    await waitUntilArmed(root, 'src/X', paths);
    // A watched folder swapped for a symlink at once, as a checkout between branches can.
    rmSync(join(root, 'src', 'X'), { recursive: true });
    symlinkSync(outside, join(root, 'src', 'X'));
    symlinkSync(outside, join(root, 'src', 'linked'));
    await until(() => paths().has('src/linked'));
    writeFileSync(join(outside, 'Target.php'), '<?php');
    writeFileSync(join(root, 'src', 'After.php'), '<?php');
    await until(() => paths().has('src/After.php'));
    await quiet();
    assert.deepEqual(
      // The arming probe in src/X was written before the swap.
      [...paths()].filter(
        (path) =>
          path.startsWith('src/linked/') ||
          (path.startsWith('src/X/') && !path.startsWith('src/X/probe-'))
      ),
      []
    );
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
    rmSync(outside, { force: true, recursive: true });
  }
});

test('folder watch: out of system watches, the rest is left out, that is said once, and the watched folders still report', async () => {
  const root = project();
  mkdirSync(join(root, 'app'));
  const attempts: string[] = [];
  const outOfWatches: WatchFolder = (path, listener) => {
    attempts.push(path);
    if (path.endsWith('app') || path.endsWith('composer')) {
      throw Object.assign(new Error('no watches left'), { code: 'ENOSPC' });
    }
    return fsWatch(path, listener);
  };
  const { errors, limits, paths, watch } = collect(root, false, undefined, outOfWatches);
  try {
    // The root, app and the folders of project() the walk follows: not node_modules, nor the packages in vendor.
    // A late event for the new app folder can ask for it again, so the paths are compared, not the asks.
    const followed = ['', 'app', 'src', 'vendor', 'vendor/composer'].map((folder) =>
      join(root, folder)
    );
    await until(() => followed.every((path) => attempts.includes(path)));
    await quiet();
    assert.deepEqual(new Set(attempts), new Set(followed));
    assert.deepEqual(limits, ['the system has no file watches left (ENOSPC)']);
    await waitUntilArmed(root, 'src', paths);
    writeFileSync(join(root, 'src', 'A.php'), '<?php');
    await until(() => paths().has('src/A.php'));
    assert.deepEqual(errors, []);
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('folder watch: past the folder limit the rest is left out, and that is said once', async () => {
  const root = project();
  for (const folder of ['a', 'b', 'c', 'd']) {
    mkdirSync(join(root, folder));
  }
  const { limits, watch } = collect(root, false, 3);
  try {
    await until(() => limits.length > 0);
    await quiet();
    assert.deepEqual(limits, ['only the first 3 folders are watched']);
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('folder watch: a root that is not there is an error', async () => {
  const { errors, watch } = collect(join(tmpdir(), 'phpantom-tree-missing-root'), false);
  await until(() => errors.length > 0);
  watch.close();
});

test('closing stops the reports', async () => {
  const root = project();
  const { paths, watch } = collect(root, false);
  try {
    await waitUntilArmed(root, 'src', paths);
    watch.close();
    writeFileSync(join(root, 'src', 'Late.php'), '<?php');
    await quiet();
    assert.equal(paths().has('src/Late.php'), false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
