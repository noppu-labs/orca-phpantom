import { basename, dirname } from 'node:path';

import type { GitResult } from './git-run.ts';

const SYMLINK_MODE = '120000';
const BLOB_TYPE = 'blob';
const TREE_ENTRY = /^(?<mode>\d+) (?<type>\S+) (?<id>[0-9a-f]+)\t/u;

type Git = (...args: string[]) => Promise<GitResult>;

type TreeEntry = { id: string; kind: 'blob' } | { kind: 'absent' } | { kind: 'unusable' };

const ABSENT: TreeEntry = { kind: 'absent' };
const UNUSABLE: TreeEntry = { kind: 'unusable' };

// The folder Git runs in, and the file's name as Git stores it.
function gitName(path: string): { cwd: string; name: string } {
  // Orca can hand over a decomposed (NFD) name on macOS, while Git stores the composed one.
  const base = basename(path);
  const name = process.platform === 'darwin' ? base.normalize('NFC') : base;
  return { cwd: dirname(path), name };
}

// What `tree` keeps at `name`: a regular blob, nothing, or something unusable (a folder, a symlink, a gitlink, an unreadable tree).
async function treeEntry(git: Git, tree: string, name: string): Promise<TreeEntry> {
  const listed = await git('ls-tree', '-z', tree, '--', name);
  if (listed.status !== 0) return UNUSABLE;
  const entry = listed.stdout.split('\0').find((item) => item !== '');
  if (entry === undefined) return ABSENT;
  const match = TREE_ENTRY.exec(entry);
  const { mode, type, id } = match?.groups ?? {};
  if (type !== BLOB_TYPE || mode === SYMLINK_MODE || id === undefined) return UNUSABLE;
  return { id, kind: 'blob' };
}

export { ABSENT, gitName, treeEntry, UNUSABLE };
export type { Git, TreeEntry };
