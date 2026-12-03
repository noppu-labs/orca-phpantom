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

async function until(condition: () => boolean, ms = 4000): Promise<void> {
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

// Why wait: the folder watch walks the tree asynchronously before its watches are all in place.
const settle = async (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));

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
      await settle();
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
    await settle();
    writeFileSync(join(root, 'node_modules', 'x', 'a.php'), '<?php');
    writeFileSync(join(root, 'vendor', 'acme', 'lib', 'b.php'), '<?php');
    writeFileSync(join(root, 'src', 'C.php'), '<?php');
    await until(() => paths().has('src/C.php'));
    await settle(200);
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
    await settle();
    mkdirSync(join(root, 'app', 'Models'), { recursive: true });
    writeFileSync(join(root, 'app', 'Models', 'User.php'), '<?php');
    await until(() => paths().has('app/Models/User.php'));
    writeFileSync(join(root, 'app', 'Models', 'Post.php'), '<?php');
    await until(() => paths().has('app/Models/Post.php'));
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('folder watch: a removed folder is reported and stops being watched', async () => {
  const root = project();
  const { paths, watch } = collect(root, false);
  try {
    await settle();
    mkdirSync(join(root, 'src', 'tempest'));
    await settle();
    rmSync(join(root, 'src'), { force: true, recursive: true });
    await until(() => paths().has('src'));
    await settle(200);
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
    await settle();
    rmSync(join(root, 'src', 'X'), { recursive: true });
    mkdirSync(join(root, 'src', 'X'));
    await settle();
    writeFileSync(join(root, 'src', 'X', 'New.php'), '<?php');
    await until(() => paths().has('src/X/New.php'));
  } finally {
    watch.close();
    rmSync(root, { force: true, recursive: true });
  }
});

test('folder watch: a symlinked folder made after the start is not followed', async () => {
  // Why: making a symlink on Windows needs privileges, and Windows uses the native watch.
  if (process.platform === 'win32') {
    return;
  }
  const root = project();
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-outside-')));
  mkdirSync(join(outside, 'deep'));
  writeFileSync(join(outside, 'deep', 'Existing.php'), '<?php');
  mkdirSync(join(root, 'src', 'X'));
  const { paths, watch } = collect(root, false);
  try {
    await settle();
    // A watched folder swapped for a symlink at once, as a checkout between branches can.
    rmSync(join(root, 'src', 'X'), { recursive: true });
    symlinkSync(outside, join(root, 'src', 'X'));
    symlinkSync(outside, join(root, 'src', 'linked'));
    await until(() => paths().has('src/linked'));
    writeFileSync(join(outside, 'Target.php'), '<?php');
    writeFileSync(join(root, 'src', 'After.php'), '<?php');
    await until(() => paths().has('src/After.php'));
    await settle(200);
    assert.deepEqual(
      [...paths()].filter((path) => path.startsWith('src/linked/') || path.startsWith('src/X/')),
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
  const outOfWatches: WatchFolder = (path, listener) => {
    if (path.endsWith('app') || path.endsWith('composer')) {
      throw Object.assign(new Error('no watches left'), { code: 'ENOSPC' });
    }
    return fsWatch(path, listener);
  };
  const { errors, limits, paths, watch } = collect(root, false, undefined, outOfWatches);
  try {
    await settle();
    assert.deepEqual(limits, ['the system has no file watches left (ENOSPC)']);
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
    await settle();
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
    await settle();
    watch.close();
    writeFileSync(join(root, 'src', 'Late.php'), '<?php');
    await settle(200);
    assert.equal(paths().has('src/Late.php'), false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
