import { execFile } from 'node:child_process';
import { basename, dirname } from 'node:path';

import { BYTES_PER_KIB } from '../constants/units.ts';

const MAX_KIB = 512;
const MAX_BYTES = MAX_KIB * BYTES_PER_KIB;
const TIMEOUT_MS = 3000;
// The worker runs in the document's directory. Resolve Git independently of that directory and PATH.
const SYSTEM_GIT =
  process.platform === 'win32' ? String.raw`C:\Program Files\Git\cmd\git.exe` : '/usr/bin/git';

async function gitBaseline(
  path: string,
  previous: string | null
): Promise<{ id: string; text?: string } | null> {
  const name = basename(path);
  const git = async (...args: string[]): Promise<string> =>
    new Promise((resolve, reject) => {
      execFile(
        SYSTEM_GIT,
        ['--no-optional-locks', '--literal-pathspecs', ...args],
        {
          cwd: dirname(path),
          encoding: 'utf8',
          maxBuffer: MAX_BYTES,
          timeout: TIMEOUT_MS,
        },
        (error, stdout) => {
          if (error) reject(new Error(error.message));
          else resolve(stdout);
        }
      );
    });
  try {
    let id: string;
    try {
      const blob = await git('rev-parse', '--verify', `HEAD:./${name}`);
      id = blob.trim();
    } catch {
      const listed = await git(
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        name
      );
      if (listed !== `${name}\0`) return null;
      id = 'new';
    }
    if (previous === id) return { id };
    const text = id === 'new' ? '' : await git('cat-file', 'blob', id);
    return text.includes('\0') ? null : { id, text };
  } catch {
    return null;
  }
}

export { gitBaseline };
