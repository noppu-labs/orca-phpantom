import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { gitBaseline } from '../../../src/services/git-baseline.ts';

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
