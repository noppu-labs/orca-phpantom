import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { findGit, gitCandidates, runsAsGit } from '../../../src/services/git-executable.ts';

test('relative PATH entries are dropped', () => {
  const list = gitCandidates({ PATH: '.:bin:/abs' }, 'linux', '/home/u');
  assert.deepEqual(list.slice(0, 2), ['/abs/git', '/usr/bin/git']);
  assert.ok(list.includes('/home/u/.nix-profile/bin/git'));
  assert.ok(list.includes('/opt/homebrew/bin/git'));
});

test('a folder on PATH and in the usual folders is listed once', () => {
  const list = gitCandidates({ PATH: '/usr/bin:/usr/bin' }, 'linux', '/home/u');
  assert.equal(list.filter((item) => item === '/usr/bin/git').length, 1);
});

test('Windows adds Git for Windows and Scoop, and skips unset variables', () => {
  const list = gitCandidates(
    {
      PATH: String.raw`C:\tools`,
      ProgramFiles: String.raw`C:\Program Files`,
      LOCALAPPDATA: String.raw`C:\Users\u\AppData\Local`,
    },
    'win32',
    String.raw`C:\Users\u`
  );
  assert.equal(list[0], String.raw`C:\tools\git.exe`);
  assert.ok(list.includes(String.raw`C:\Program Files\Git\cmd\git.exe`));
  assert.ok(list.includes(String.raw`C:\Users\u\AppData\Local\Programs\Git\cmd\git.exe`));
  assert.ok(list.includes(String.raw`C:\Users\u\scoop\shims\git.exe`));
  assert.ok(!list.some((item) => item.includes('undefined')));
  assert.ok(!list.some((item) => item.startsWith('\\')));
});

test('findGit takes the first candidate whose probe passes', async () => {
  const probed: string[] = [];
  const found = await findGit(['/a/git', '/b/git', '/c/git'], async (file) => {
    probed.push(file);
    return file === '/b/git';
  });
  assert.equal(found, '/b/git');
  assert.deepEqual(probed, ['/a/git', '/b/git']);
});

test('findGit gives null when none passes', async () => {
  assert.equal(await findGit(['/a/git'], async () => false), null);
  assert.equal(await findGit([], async () => true), null);
});

test('findGit moves on from a probe that throws', async () => {
  const found = await findGit(['/a/git', '/b/git'], async (file) => {
    if (file === '/a/git') throw new Error('boom');
    return true;
  });
  assert.equal(found, '/b/git');
});

test('Windows PATH is split on semicolons and a relative entry is dropped', () => {
  const list = gitCandidates(
    { PATH: String.raw`C:\one;rel\dir;D:\two` },
    'win32',
    String.raw`C:\Users\u`
  );
  assert.deepEqual(list.slice(0, 2), [String.raw`C:\one\git.exe`, String.raw`D:\two\git.exe`]);
  assert.ok(!list.some((item) => item.includes('rel')));
});

test('Windows PATH keeps drive and UNC entries and drops root-relative ones', () => {
  const list = gitCandidates(
    { PATH: String.raw`\tools;/tools;C:/fwd;\\server\share\bin;C:rel;E:\three` },
    'win32',
    String.raw`C:\Users\u`
  );
  assert.deepEqual(list.slice(0, 3), [
    String.raw`C:\fwd\git.exe`,
    String.raw`\\server\share\bin\git.exe`,
    String.raw`E:\three\git.exe`,
  ]);
  assert.ok(!list.some((item) => item.includes('tools') || item.includes('rel')));
});

test('the default probe accepts only an executable that runs and exits 0', async () => {
  if (process.platform === 'win32') return;
  const dir = await mkdtemp(join(tmpdir(), 'phpantom-probe-'));
  try {
    const plain = join(dir, 'plain');
    await writeFile(plain, '#!/bin/sh\nexit 0\n');
    await chmod(plain, 0o644);
    const failing = join(dir, 'failing');
    await writeFile(failing, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const working = join(dir, 'working');
    await writeFile(working, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    assert.equal(await runsAsGit(join(dir, 'missing')), false);
    assert.equal(await runsAsGit(plain), false);
    assert.equal(await runsAsGit(failing), false);
    assert.equal(await runsAsGit(working), true);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
