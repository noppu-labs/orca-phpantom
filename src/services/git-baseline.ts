import { basename, dirname } from 'node:path';

import type { GitBaseline } from '../protocol.ts';
import { gitEnv, runGit, type GitResult } from './git-run.ts';

const NEW_FILE_ID = 'new';

const SYMLINK_MODE = '120000';
const BLOB_TYPE = 'blob';
const TREE_ENTRY = /^(?<mode>\d+) (?<type>\S+) (?<id>[0-9a-f]+)\t/u;

type Git = (...args: string[]) => Promise<GitResult>;

type Committed = { id: string; kind: 'blob' } | { kind: 'absent' } | { kind: 'unusable' };

const ABSENT: Committed = { kind: 'absent' };
const UNUSABLE: Committed = { kind: 'unusable' };

// Where HEAD keeps `name`: a blob, absent, or unusable (a folder, a symlink, a gitlink, an unreadable tree).
async function committedBlob(git: Git, name: string): Promise<Committed> {
  // Status 1 is an unborn HEAD, which has no tree to read.
  const head = await git('rev-parse', '--verify', '--quiet', 'HEAD');
  if (head.status === 1) return ABSENT;
  if (head.status !== 0) return UNUSABLE;
  const tree = await git('ls-tree', '-z', 'HEAD', '--', name);
  if (tree.status !== 0) return UNUSABLE;
  const entry = tree.stdout.split('\0').find((item) => item !== '');
  if (entry === undefined) return ABSENT;
  const match = TREE_ENTRY.exec(entry);
  const { mode, type, id } = match?.groups ?? {};
  if (type !== BLOB_TYPE || mode === SYMLINK_MODE || id === undefined) return UNUSABLE;
  return { id, kind: 'blob' };
}

// Git runs in the document's folder, so `git` must be an absolute path. A bare name could let that folder supply the executable.
// Tests pass `env` to check the hardening that holds without GIT_NO_LAZY_FETCH.
async function gitBaseline(
  git: string,
  path: string,
  previous: string | null,
  env: NodeJS.ProcessEnv = gitEnv(process.env)
): Promise<GitBaseline | null> {
  // Orca can hand over a decomposed (NFD) name on macOS, while Git stores the composed one.
  const base = basename(path);
  const name = process.platform === 'darwin' ? base.normalize('NFC') : base;
  const cwd = dirname(path);
  const exec: Git = async (...args) => runGit(git, cwd, env, args);
  try {
    const committed = await committedBlob(exec, name);
    if (committed.kind === 'unusable') return null;
    let id = NEW_FILE_ID;
    if (committed.kind === 'blob') {
      ({ id } = committed);
    } else {
      const listed = await exec(
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        name
      );
      if (listed.status !== 0) return null;
      // An unmerged path is listed once per stage, so compare the distinct names.
      const names = new Set(listed.stdout.split('\0').filter((item) => item !== ''));
      if (names.size !== 1 || !names.has(name)) return null;
    }
    if (previous === id) return { id };
    if (id === NEW_FILE_ID) return { id, text: '' };
    const content = await exec('cat-file', 'blob', id);
    if (content.status !== 0 || content.stdout.includes('\0')) return null;
    return { id, text: content.stdout };
  } catch {
    return null;
  }
}

export { gitEnv } from './git-run.ts';
export { gitBaseline, NEW_FILE_ID };
