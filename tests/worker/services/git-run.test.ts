import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { GIT_ARGS, gitEnv, runGit } from '../../../src/services/git-run.ts';

const windows = process.platform === 'win32';
// The scripts need the shell's tools, and nothing else from this process.
const ENV = { PATH: process.env.PATH ?? '/usr/bin:/bin' };

// Runs `body` with a shell script standing in for Git, so no test depends on a Git being installed.
const withScript = async (
  script: string,
  body: (git: string, cwd: string) => Promise<void>
): Promise<void> => {
  const cwd = await mkdtemp(join(tmpdir(), 'phpantom-git-run-'));
  try {
    const git = join(cwd, 'git');
    await writeFile(git, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    await body(git, cwd);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
};

test('runGit passes the hardening flags before the arguments', async () => {
  if (windows) return;
  await withScript(`printf '%s\\n' "$@"`, async (git, cwd) => {
    const result = await runGit(git, cwd, ENV, ['blame', '--', 'a.php']);
    assert.deepEqual(result, {
      status: 0,
      stdout: `${[...GIT_ARGS, 'blame', '--', 'a.php'].join('\n')}\n`,
      stderr: '',
    });
  });
});

test('runGit writes its input to stdin and closes it', async () => {
  if (windows) return;
  await withScript('cat', async (git, cwd) => {
    const result = await runGit(git, cwd, ENV, [], { input: 'one\ntwo\n' });
    assert.deepEqual(result, { status: 0, stdout: 'one\ntwo\n', stderr: '' });
  });
});

test('runGit resolves when Git exits without reading an input larger than a pipe holds', async () => {
  if (windows) return;
  await withScript('exit 0', async (git, cwd) => {
    const input = 'x'.repeat(4 * 1024 * 1024);
    assert.deepEqual(await runGit(git, cwd, ENV, [], { input }), {
      status: 0,
      stdout: '',
      stderr: '',
    });
  });
});

test('runGit resolves a non-zero exit with its status and output', async () => {
  if (windows) return;
  await withScript('echo out; exit 3', async (git, cwd) => {
    assert.deepEqual(await runGit(git, cwd, ENV, []), { status: 3, stdout: 'out\n', stderr: '' });
  });
});

test('runGit returns what Git wrote to stderr, on success and on a non-zero exit', async () => {
  if (windows) return;
  await withScript('echo warning >&2', async (git, cwd) => {
    assert.deepEqual(await runGit(git, cwd, ENV, []), {
      status: 0,
      stdout: '',
      stderr: 'warning\n',
    });
  });
  await withScript('echo fatal: no >&2; exit 128', async (git, cwd) => {
    assert.deepEqual(await runGit(git, cwd, ENV, []), {
      status: 128,
      stdout: '',
      stderr: 'fatal: no\n',
    });
  });
});

test('runGit rejects when Git runs past its timeout', async () => {
  if (windows) return;
  await withScript('exec sleep 5', async (git, cwd) => {
    await assert.rejects(runGit(git, cwd, ENV, [], { timeoutMs: 100 }));
  });
});

test('runGit rejects when Git writes more than maxBytes', async () => {
  if (windows) return;
  await withScript('head -c 65536 /dev/zero', async (git, cwd) => {
    await assert.rejects(runGit(git, cwd, ENV, [], { maxBytes: 100 }));
  });
});

test('runGit rejects when Git cannot start', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'phpantom-git-run-'));
  try {
    await assert.rejects(runGit(join(cwd, 'no-such-git'), cwd, ENV, []));
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});

test('runGit rejects when a signal stops Git', async () => {
  if (windows) return;
  await withScript('kill -9 $$', async (git, cwd) => {
    await assert.rejects(runGit(git, cwd, ENV, []));
  });
});

test('gitEnv drops every inherited GIT_ variable, whatever its case, and keeps the rest', () => {
  const env = gitEnv({
    GIT_DIR: '/elsewhere',
    GIT_INDEX_FILE: '/elsewhere/index',
    git_work_tree: '/elsewhere',
    HOME: '/home/someone',
    LEGIT_SETTING: 'kept',
    PATH: '/usr/bin',
  });
  assert.deepEqual(env, {
    GIT_ALLOW_PROTOCOL: '',
    GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0',
    HOME: '/home/someone',
    LEGIT_SETTING: 'kept',
    PATH: '/usr/bin',
  });
});

test('gitEnv drops GIT_ variables, refuses every transport and disables lazy fetch', () => {
  assert.deepEqual(gitEnv({ PATH: '/x', GIT_DIR: '/d', git_index_file: 'i' }), {
    PATH: '/x',
    GIT_ALLOW_PROTOCOL: '',
    GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
});
