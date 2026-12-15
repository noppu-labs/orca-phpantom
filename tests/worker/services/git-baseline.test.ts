import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test as plainTest } from 'orca/testing';

import {
  gitBaseline as baseline,
  gitEnv,
  NEW_FILE_ID,
} from '../../../src/services/git-baseline.ts';
import { findGit, gitCandidates } from '../../../src/services/git-executable.ts';

const GIT = await findGit(gitCandidates(process.env, process.platform, homedir()));

// Every test below needs Git; without it they pass vacuously, as the router's own test covers its absence.
const gitBaseline = async (path: string, previous: string | null) =>
  baseline(GIT ?? 'git', path, previous);

const test = (name: string, body: () => void | Promise<void>): void => {
  plainTest(name, async () => {
    if (GIT === null) {
      // CI has Git, so a missing one there is a broken lookup, not a reason to pass.
      assert.ok((process.env.CI ?? '') === '', 'Git was not found, and CI must have it');
      return;
    }
    await body();
  });
};

test('Git gutter follows HEAD across edits, staging and commits, and skips ignored files', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  const name = '-[example].php';
  const file = join(cwd, name);
  const git = (...args: string[]): void => {
    execFileSync(
      GIT ?? 'git',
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
    const first = await gitBaseline(file, null);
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
    GIT ?? 'git',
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

// The marker path travels in an environment variable, so a quote in it cannot break the script.
const MARKER_ENV = 'PHPANTOM_TEST_MARKER';
const markerScript = async (dir: string, marker: string): Promise<string> => {
  const script = join(dir, 'hook.sh');
  await writeFile(script, `#!/bin/sh\necho ran > "$${MARKER_ENV}"\n`, { mode: 0o755 });
  process.env[MARKER_ENV] = marker;
  return script;
};
const savedMarker = process.env[MARKER_ENV];
const restoreMarker = (): void => {
  if (savedMarker === undefined) delete process.env.PHPANTOM_TEST_MARKER;
  else process.env[MARKER_ENV] = savedMarker;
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
    restoreMarker();
    await rm(cwd, { force: true, recursive: true });
  }
});

test('a partial clone does not lazily fetch, so its uploadpack never runs', async () => {
  if (windows) return;
  const root = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  try {
    const origin = join(root, 'origin');
    const clone = join(root, 'clone');
    await mkdir(origin);
    runGit(origin, 'init', '-q');
    runGit(origin, 'config', 'uploadpack.allowFilter', 'true');
    await writeFile(join(origin, 'tracked.php'), 'committed');
    runGit(origin, 'add', '--', 'tracked.php');
    runGit(origin, 'commit', '-qm', 'first');
    runGit(root, 'clone', '-q', '--filter=tree:0', '--no-checkout', `file://${origin}`, clone);
    const marker = join(root, 'marker');
    const hook = await markerScript(root, marker);
    runGit(clone, 'config', 'remote.origin.uploadpack', hook);
    assert.equal(await gitBaseline(join(clone, 'tracked.php'), null), null);
    assert.equal(existsSync(marker), false);
  } finally {
    restoreMarker();
    await rm(root, { force: true, recursive: true });
  }
});

// Git older than 2.45 ignores GIT_NO_LAZY_FETCH, so these run without it: the rest of the hardening must hold alone.
const olderGitEnv = (): NodeJS.ProcessEnv => {
  const env = gitEnv(process.env);
  delete env.GIT_NO_LAZY_FETCH;
  return env;
};

test('without GIT_NO_LAZY_FETCH, a repository protocol.file.allow does not let a lazy fetch run', async () => {
  if (windows) return;
  const root = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  try {
    const origin = join(root, 'origin');
    const clone = join(root, 'clone');
    await mkdir(origin);
    runGit(origin, 'init', '-q');
    runGit(origin, 'config', 'uploadpack.allowFilter', 'true');
    await writeFile(join(origin, 'tracked.php'), 'committed');
    runGit(origin, 'add', '--', 'tracked.php');
    runGit(origin, 'commit', '-qm', 'first');
    runGit(root, 'clone', '-q', '--filter=blob:none', '--no-checkout', `file://${origin}`, clone);
    const marker = join(root, 'marker');
    const hook = await markerScript(root, marker);
    runGit(clone, 'config', 'protocol.file.allow', 'always');
    runGit(clone, 'config', 'remote.origin.uploadpack', hook);
    const answer = await baseline(GIT ?? 'git', join(clone, 'tracked.php'), null, olderGitEnv());
    assert.equal(answer, null);
    assert.equal(existsSync(marker), false);
  } finally {
    restoreMarker();
    await rm(root, { force: true, recursive: true });
  }
});

test('without GIT_NO_LAZY_FETCH, a bare repository planted in a clone is refused', async () => {
  if (windows) return;
  const root = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  try {
    const origin = join(root, 'origin');
    const clone = join(root, 'clone');
    const marker = join(root, 'marker');
    const hook = await markerScript(root, marker);
    // A tracked folder that Git discovers as a bare repository, carrying its own config.
    const planted = join(origin, 'vendor', 'pkg');
    await mkdir(join(planted, 'refs', 'heads'), { recursive: true });
    await mkdir(join(planted, 'objects'));
    await writeFile(join(planted, 'HEAD'), 'ref: refs/heads/main\n');
    await writeFile(join(planted, 'refs', 'heads', 'main'), `${'1'.repeat(40)}\n`);
    await writeFile(join(planted, 'objects', '.keep'), '');
    await writeFile(
      join(planted, 'config'),
      [
        '[core]',
        '\trepositoryformatversion = 1',
        '\tbare = true',
        '[extensions]',
        '\tpartialClone = origin',
        '[remote "origin"]',
        `\turl = file://${origin}`,
        '\tpromisor = true',
        `\tuploadpack = ${hook}`,
        '[protocol "file"]',
        '\tallow = always',
        '',
      ].join('\n')
    );
    await writeFile(join(planted, 'a.php'), 'x');
    runGit(origin, 'init', '-q');
    runGit(origin, 'add', '--', 'vendor');
    runGit(origin, 'commit', '-qm', 'first');
    // Never run Git inside vendor/pkg here: it would fire the planted uploadpack.
    runGit(root, 'clone', '-q', origin, clone);
    assert.ok(existsSync(join(clone, 'vendor', 'pkg', 'config')));
    const file = join(clone, 'vendor', 'pkg', 'a.php');
    assert.equal(await baseline(GIT ?? 'git', file, null, olderGitEnv()), null);
    assert.equal(existsSync(marker), false);
  } finally {
    restoreMarker();
    await rm(root, { force: true, recursive: true });
  }
});

test('a bare repository planted in a clone is not read', async () => {
  if (windows) return;
  const root = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  try {
    const source = join(root, 'source');
    const origin = join(root, 'origin');
    const clone = join(root, 'clone');
    await mkdir(source);
    runGit(source, 'init', '-q');
    await writeFile(join(source, 'a.php'), 'planted');
    runGit(source, 'add', '--', 'a.php');
    runGit(source, 'commit', '-qm', 'first');
    await mkdir(join(origin, 'vendor'), { recursive: true });
    const planted = join(origin, 'vendor', 'pkg');
    runGit(root, 'clone', '-q', '--bare', source, planted);
    // Git tracks no empty folder, so the refs must be loose files to survive the clone.
    const head = runGit(source, 'rev-parse', 'HEAD').trim();
    await mkdir(join(planted, 'refs', 'heads'), { recursive: true });
    await writeFile(join(planted, 'refs', 'heads', 'main'), `${head}\n`);
    await writeFile(join(planted, 'HEAD'), 'ref: refs/heads/main\n');
    await writeFile(join(planted, 'a.php'), 'mine');
    runGit(origin, 'init', '-q');
    runGit(origin, 'add', '--', 'vendor');
    runGit(origin, 'commit', '-qm', 'first');
    runGit(root, 'clone', '-q', origin, clone);
    assert.equal(await gitBaseline(join(clone, 'vendor', 'pkg', 'a.php'), null), null);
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
      await mkdir(dir);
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

test('gitEnv drops GIT_ variables, refuses every transport and disables lazy fetch', () => {
  assert.deepEqual(gitEnv({ PATH: '/x', GIT_DIR: '/d', git_index_file: 'i' }), {
    PATH: '/x',
    GIT_ALLOW_PROTOCOL: '',
    GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
});

const commitFile = async (cwd: string, name: string, text: string): Promise<void> => {
  await writeFile(join(cwd, name), text);
  runGit(cwd, 'add', '--', name);
  runGit(cwd, 'commit', '-qm', `add ${name}`);
};

const withRepo = async (body: (cwd: string) => Promise<void>): Promise<void> => {
  const cwd = await mkdtemp(join(tmpdir(), 'phpantom-git-'));
  try {
    runGit(cwd, 'init', '-q', '-b', 'main');
    await body(cwd);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
};

test('an unreadable HEAD tree gives null, not an all-added file', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, 'a.php', 'committed');
    const tree = runGit(cwd, 'rev-parse', 'HEAD^{tree}').trim();
    await rm(join(cwd, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true });
    assert.equal(await gitBaseline(join(cwd, 'a.php'), null), null);
  });
});

test('a file in a subfolder reads its committed blob', async () => {
  await withRepo(async (cwd) => {
    await mkdir(join(cwd, 'sub'));
    await commitFile(cwd, 'sub/a.php', 'nested');
    assert.equal((await gitBaseline(join(cwd, 'sub', 'a.php'), null))?.text, 'nested');
  });
});

test('a modify/delete conflict counts as a new file', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, 'a.php', 'base');
    runGit(cwd, 'checkout', '-q', '-b', 'other');
    await commitFile(cwd, 'a.php', 'changed');
    runGit(cwd, 'checkout', '-q', 'main');
    runGit(cwd, 'rm', '-q', '--', 'a.php');
    runGit(cwd, 'commit', '-qm', 'delete');
    try {
      runGit(cwd, 'merge', '-q', 'other');
    } catch {
      // The conflict is the point.
    }
    assert.deepEqual(await gitBaseline(join(cwd, 'a.php'), null), { id: NEW_FILE_ID, text: '' });
  });
});

test('an NFD file name on macOS reads its committed blob', async () => {
  if (process.platform !== 'darwin') return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, 'café.php'.normalize('NFC'), 'accent');
    const decomposed = 'café.php'.normalize('NFD');
    assert.equal((await gitBaseline(join(cwd, decomposed), null))?.text, 'accent');
  });
});

test('a path that is a folder in HEAD gives null', async () => {
  await withRepo(async (cwd) => {
    await mkdir(join(cwd, 'dir'));
    await commitFile(cwd, 'dir/a.php', 'x');
    assert.equal(await gitBaseline(join(cwd, 'dir'), null), null);
  });
});

test('a repository with no commits treats a staged file as new', async () => {
  await withRepo(async (cwd) => {
    await writeFile(join(cwd, 'a.php'), 'x');
    runGit(cwd, 'add', '--', 'a.php');
    assert.deepEqual(await gitBaseline(join(cwd, 'a.php'), null), { id: NEW_FILE_ID, text: '' });
  });
});

test('an NFD name for an untracked file on macOS is still a new file', async () => {
  if (process.platform !== 'darwin') return;
  await withRepo(async (cwd) => {
    await writeFile(join(cwd, 'caf\u00E9.php'.normalize('NFC')), 'x');
    const decomposed = 'caf\u00E9.php'.normalize('NFD');
    assert.deepEqual(await gitBaseline(join(cwd, decomposed), null), {
      id: NEW_FILE_ID,
      text: '',
    });
  });
});

test('a symlink committed in HEAD gives null', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, 'target.php', 'x');
    await symlink('target.php', join(cwd, 'link.php'));
    runGit(cwd, 'add', '--', 'link.php');
    runGit(cwd, 'commit', '-qm', 'link');
    assert.equal(await gitBaseline(join(cwd, 'link.php'), null), null);
  });
});

test('a gitlink in HEAD gives null', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, 'a.php', 'x');
    const sha = runGit(cwd, 'rev-parse', 'HEAD').trim();
    runGit(cwd, 'update-index', '--add', '--cacheinfo', `160000,${sha},sub`);
    runGit(cwd, 'commit', '-qm', 'gitlink');
    assert.equal(await gitBaseline(join(cwd, 'sub'), null), null);
  });
});

test('file names with a space or a newline read their committed blob', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, 'a b.php', 'spaced');
    assert.equal((await gitBaseline(join(cwd, 'a b.php'), null))?.text, 'spaced');
    if (windows) return;
    await commitFile(cwd, 'a\nb.php', 'broken');
    assert.equal((await gitBaseline(join(cwd, 'a\nb.php'), null))?.text, 'broken');
  });
});
