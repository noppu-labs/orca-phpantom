import { assert, test } from 'orca/testing';

import { findGit, gitCandidates } from '../../../src/services/git-executable.ts';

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
