import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { gitName, treeEntry, type Git } from '../../../src/services/git-head.ts';

const ID = 'c'.repeat(40);

// A Git that answers ls-tree with `stdout` and `status`, and records what it was asked.
const lsTree = (stdout: string, status = 0) => {
  const calls: string[][] = [];
  const git: Git = async (...args) => {
    calls.push(args);
    return { status, stderr: '', stdout };
  };
  return { calls, git };
};

test('gitName splits the folder from the name', () => {
  assert.deepEqual(gitName(join('/repo', 'src', 'A.php')), {
    cwd: join('/repo', 'src'),
    name: 'A.php',
  });
});

test('gitName composes a decomposed name on macOS only', () => {
  const decomposed = 'Café.php';
  const { name } = gitName(join('/repo', decomposed));
  assert.equal(name, process.platform === 'darwin' ? 'Café.php' : decomposed);
});

test('treeEntry reads a regular or executable blob from the tree it is given', async () => {
  for (const mode of ['100644', '100755']) {
    const { calls, git } = lsTree(`${mode} blob ${ID}\tA.php\0`);
    assert.deepEqual(await treeEntry(git, 'HEAD', 'A.php'), { id: ID, kind: 'blob' });
    assert.deepEqual(calls, [['ls-tree', '-z', 'HEAD', '--', 'A.php']]);
  }
});

test('treeEntry finds nothing for a name the tree lacks', async () => {
  assert.deepEqual(await treeEntry(lsTree('').git, 'HEAD', 'A.php'), { kind: 'absent' });
});

test('treeEntry refuses a symlink, a submodule, a folder and a tree it cannot read', async () => {
  for (const stdout of [
    `120000 blob ${ID}\tA.php\0`,
    `160000 commit ${ID}\tA.php\0`,
    `040000 tree ${ID}\tA.php\0`,
    'not an entry\0',
  ]) {
    assert.deepEqual(await treeEntry(lsTree(stdout).git, 'HEAD', 'A.php'), { kind: 'unusable' });
  }
  assert.deepEqual(await treeEntry(lsTree('', 128).git, 'HEAD', 'A.php'), { kind: 'unusable' });
});
