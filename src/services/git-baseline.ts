import { execFile } from 'node:child_process';
import { basename, dirname } from 'node:path';

import { BYTES_PER_KIB } from '../constants/units.ts';
import type { GitBaseline } from '../protocol.ts';

const MAX_KIB = 512;
const MAX_BYTES = MAX_KIB * BYTES_PER_KIB;
const TIMEOUT_MS = 3000;
const NEW_FILE_ID = 'new';
// The worker runs in the document's directory. Resolve Git independently of that directory and PATH.
const SYSTEM_GIT =
  process.platform === 'win32' ? String.raw`C:\Program Files\Git\cmd\git.exe` : '/usr/bin/git';
// An empty fsmonitor value, not `false`: Git 2.35 and older read `false` as a hook path.
// Git older than 2.45 ignores GIT_NO_LAZY_FETCH, so protocol.allow=never refuses every transport.
// That stops a lazy fetch before Git spawns the remote's upload-pack.
const GIT_ARGS = [
  '-c',
  'core.fsmonitor=',
  '-c',
  'protocol.allow=never',
  '--no-optional-locks',
  '--literal-pathspecs',
];

// A GIT_DIR or GIT_INDEX_FILE inherited from the shell must not redirect the lookup.
function gitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!/^GIT_/iu.test(key)) clean[key] = value;
  }
  return { ...clean, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };
}

interface GitResult {
  status: number;
  stdout: string;
}

// Run rejects only when Git could not run to completion: a spawn failure, a kill or a signal.
// A kill covers a timeout and maxBuffer. Any exit status resolves, so a caller can read it.
async function run(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    execFile(
      SYSTEM_GIT,
      [...GIT_ARGS, ...args],
      {
        cwd,
        encoding: 'utf8',
        env: gitEnv(process.env),
        maxBuffer: MAX_BYTES,
        timeout: TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout) => {
        if (!error) {
          resolve({ status: 0, stdout });
        } else if (typeof error.code === 'number' && error.killed !== true && !error.signal) {
          resolve({ status: error.code, stdout });
        } else {
          reject(new Error(error.message));
        }
      }
    );
  });
}

async function gitBaseline(path: string, previous: string | null): Promise<GitBaseline | null> {
  const name = basename(path);
  const cwd = dirname(path);
  const git = async (...args: string[]): Promise<GitResult> => run(cwd, args);
  try {
    let id: string;
    const blob = await git('rev-parse', '--verify', `HEAD:./${name}`);
    if (blob.status === 0) {
      id = blob.stdout.trim();
    } else {
      const listed = await git(
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        name
      );
      if (listed.status !== 0 || listed.stdout !== `${name}\0`) return null;
      id = NEW_FILE_ID;
    }
    if (previous === id) return { id };
    if (id === NEW_FILE_ID) return { id, text: '' };
    const content = await git('cat-file', 'blob', id);
    if (content.status !== 0 || content.stdout.includes('\0')) return null;
    return { id, text: content.stdout };
  } catch {
    return null;
  }
}

export { gitBaseline, gitEnv, NEW_FILE_ID };
