import { execFile } from 'node:child_process';

import { BYTES_PER_KIB } from '../constants/units.ts';

const MAX_KIB = 512;
const DEFAULT_MAX_BYTES = MAX_KIB * BYTES_PER_KIB;
const DEFAULT_TIMEOUT_MS = 3000;
// An empty fsmonitor value, not `false`: Git 2.35 and older read `false` as a hook path.
// Git 2.38 and newer refuses, with safe.bareRepository=explicit, a bare repository found by discovery.
// A clone can carry one as tracked files, with config of its own. Older Git ignores the key.
const GIT_ARGS: readonly string[] = [
  '-c',
  'core.fsmonitor=',
  '-c',
  'protocol.allow=never',
  '-c',
  'safe.bareRepository=explicit',
  '--no-optional-locks',
  '--literal-pathspecs',
];

// A GIT_DIR or GIT_INDEX_FILE inherited from the shell must not redirect the lookup.
// Git older than 2.45 ignores GIT_NO_LAZY_FETCH, so the remote's upload-pack must be stopped another way.
// An empty GIT_ALLOW_PROTOCOL (Git 2.6.1 and newer) refuses every transport, whatever protocol.*.allow the repository sets.
function gitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!/^GIT_/iu.test(key)) clean[key] = value;
  }
  return { ...clean, GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };
}

function noop(): void {
  // Nothing to do: the exit status answers.
}

interface GitResult {
  status: number;
  stdout: string;
  stderr: string;
}

interface GitRunOptions {
  /** Written to Git's stdin, which is then closed. */
  input?: string;
  timeoutMs?: number;
  maxBytes?: number;
}

// Rejects only when Git could not run to completion: a spawn failure, a kill or a signal.
// A kill covers a timeout and maxBuffer. Any exit status resolves, so a caller can read it.
async function runGit(
  git: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  args: string[],
  options: GitRunOptions = {}
): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      git,
      [...GIT_ARGS, ...args],
      {
        cwd,
        encoding: 'utf8',
        env,
        maxBuffer: options.maxBytes ?? DEFAULT_MAX_BYTES,
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ status: 0, stderr, stdout });
        } else if (typeof error.code === 'number' && error.killed !== true && !error.signal) {
          resolve({ status: error.code, stderr, stdout });
        } else {
          reject(new Error(error.message));
        }
      }
    );
    // Git may exit before reading all of its input; the exit status still answers.
    child.stdin?.on('error', noop);
    child.stdin?.end(options.input);
  });
}

export { GIT_ARGS, gitEnv, runGit };
export type { GitResult, GitRunOptions };
