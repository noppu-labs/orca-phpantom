import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { gitBaseline, gitEnv, NEW_FILE_ID } from '../../../src/services/git-baseline.ts';

test('Git gutter follows HEAD across edits, staging and commits, and skips ignored files', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  const name = '-[example].php';
  const file = join(cwd, name);
  const git = (...args: string[]): void => {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.org',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd }
    );
  };
  try {
    await writeFile(file, 'first');
    assert.equal(await gitBaseline(file, null), null);
    git('init', '-q');
    assert.deepEqual(await gitBaseline(file, null), { id: 'new', text: '' });
    git('add', '--', name);
    git('commit', '-qm', 'first');
    // The committed blob must still be readable when PATH contains no Git executable.
    const savedPath = process.env.PATH;
    let first;
    try {
      process.env.PATH = cwd;
      first = await gitBaseline(file, null);
    } finally {
      if (savedPath === undefined) delete process.env.PATH;
      else process.env.PATH = savedPath;
    }
    assert.ok(first);
    assert.equal(first.text, 'first');
    await writeFile(file, 'second');
    git('add', '--', name);
    assert.deepEqual(await gitBaseline(file, first.id), { id: first.id });
    git('commit', '-qm', 'second');
    assert.equal((await gitBaseline(file, first.id))?.text, 'second');
    await writeFile(join(cwd, '.gitignore'), 'ignored.php\n');
    await writeFile(join(cwd, 'ignored.php'), '');
    assert.equal(await gitBaseline(join(cwd, 'ignored.php'), null), null);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});

const windows = process.platform === 'win32';

const runGit = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.org',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' }
  );

const markerScript = async (dir: string, marker: string): Promise<string> => {
  const script = join(dir, 'hook.sh');
  await writeFile(script, `#!/bin/sh\necho ran > '${marker}'\n`, { mode: 0o755 });
  return script;
};

test('an untracked file does not run the repository fsmonitor hook', async () => {
  if (windows) return;
  const cwd = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  try {
    runGit(cwd, 'init', '-q');
    const marker = join(cwd, 'marker');
    const hook = await markerScript(cwd, marker);
    runGit(cwd, 'config', 'core.fsmonitor', hook);
    const file = join(cwd, 'untracked.php');
    await writeFile(file, 'x');
    assert.deepEqual(await gitBaseline(file, null), { id: NEW_FILE_ID, text: '' });
    assert.equal(existsSync(marker), false);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});

test('a partial clone does not lazily fetch, so its uploadpack never runs', async () => {
  if (windows) return;
  const root = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  try {
    const origin = join(root, 'origin');
    const clone = join(root, 'clone');
    execFileSync('mkdir', [origin]);
    runGit(origin, 'init', '-q');
    runGit(origin, 'config', 'uploadpack.allowFilter', 'true');
    await writeFile(join(origin, 'tracked.php'), 'committed');
    runGit(origin, 'add', '--', 'tracked.php');
    runGit(origin, 'commit', '-qm', 'first');
    runGit(root, 'clone', '-q', '--filter=tree:0', '--no-checkout', `file://${origin}`, clone);
    const marker = join(root, 'marker');
    const hook = await markerScript(root, marker);
    runGit(clone, 'config', 'remote.origin.uploadpack', hook);
    await gitBaseline(join(clone, 'tracked.php'), null);
    assert.equal(existsSync(marker), false);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test('GIT_DIR in the worker environment does not redirect the lookup', async () => {
  if (windows) return;
  const root = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  const saved = process.env.GIT_DIR;
  try {
    const mine = join(root, 'mine');
    const other = join(root, 'other');
    for (const [dir, text] of [
      [mine, 'mine'],
      [other, 'other'],
    ] as const) {
      execFileSync('mkdir', [dir]);
      runGit(dir, 'init', '-q');
      await writeFile(join(dir, 'a.php'), text);
      runGit(dir, 'add', '--', 'a.php');
      runGit(dir, 'commit', '-qm', 'first');
    }
    process.env.GIT_DIR = join(other, '.git');
    assert.equal((await gitBaseline(join(mine, 'a.php'), null))?.text, 'mine');
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
    await rm(root, { force: true, recursive: true });
  }
});

test('gitEnv drops GIT_ variables and disables lazy fetch', () => {
  assert.deepEqual(gitEnv({ PATH: '/x', GIT_DIR: '/d', git_index_file: 'i' }), {
    PATH: '/x',
    GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
});
