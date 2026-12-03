import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { listFiles, takeUnder } from '../../../../src/services/lsp/known-files.ts';

/** A Composer project with a few files where the locator walks and a few where it does not. */
function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-list-')));
  for (const folder of [
    'src/Deep',
    'vendor/acme',
    'node_modules/x',
    '.git',
    'packages/lib/vendor',
  ]) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  for (const file of [
    'composer.json',
    'src/A.php',
    'src/Deep/B.php',
    'vendor/acme/C.php',
    'node_modules/x/d.php',
    '.git/HEAD',
    'packages/lib/vendor/E.php',
  ]) {
    writeFileSync(join(root, file), '');
  }
  return root;
}

test('listFiles lists the files in the folders the locator walks', async () => {
  const root = project();
  try {
    const { complete, files } = await listFiles(root, '');
    assert.equal(complete, true);
    // Vendor is skipped only beside a composer.json, and packages/lib has none.
    assert.deepEqual(
      new Set(files),
      new Set(['composer.json', 'src/A.php', 'src/Deep/B.php', 'packages/lib/vendor/E.php'])
    );
    assert.deepEqual(
      new Set((await listFiles(root, 'src')).files),
      new Set(['src/A.php', 'src/Deep/B.php'])
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('listFiles names a symlinked folder without following it', async () => {
  // Why: making a symlink on Windows needs privileges.
  if (process.platform === 'win32') {
    return;
  }
  const root = project();
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-outside-')));
  try {
    writeFileSync(join(outside, 'Out.php'), '');
    symlinkSync(outside, join(root, 'src', 'linked'));
    const { files } = await listFiles(root, 'src');
    assert.deepEqual(new Set(files), new Set(['src/A.php', 'src/Deep/B.php', 'src/linked']));
  } finally {
    rmSync(root, { force: true, recursive: true });
    rmSync(outside, { force: true, recursive: true });
  }
});

test('listFiles stops at the folder limit, or when told to, and says the list is short', async () => {
  const root = project();
  try {
    const limited = await listFiles(root, '', { maxFolders: 1 });
    assert.equal(limited.complete, false);
    assert.deepEqual(limited.files, ['composer.json']);
    const stopped = await listFiles(root, '', { stopped: () => true });
    assert.deepEqual(stopped, { complete: false, files: [] });
    assert.deepEqual(await listFiles(root, 'missing'), { complete: true, files: [] });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('takeUnder takes the paths inside the folders, and only whole folder names', () => {
  const known = new Set(['src/Y/A.php', 'src/Y/Deep/B.php', 'src/Y2/C.php', 'src/Y.php', 'D.php']);
  assert.deepEqual(
    new Set(takeUnder(known, new Set(['src/Y']))),
    new Set(['src/Y/A.php', 'src/Y/Deep/B.php'])
  );
  assert.deepEqual(known, new Set(['D.php', 'src/Y.php', 'src/Y2/C.php']));
  assert.deepEqual(takeUnder(known, new Set()), []);
  assert.deepEqual(takeUnder(known, new Set(['D.php'])), []);
});
