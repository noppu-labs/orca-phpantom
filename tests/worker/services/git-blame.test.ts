import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { devNull, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test as plainTest } from 'orca/testing';

import { BLAME_MAX_LINES, gitBlame as blame, parseBlame } from '../../../src/services/git-blame.ts';
import { findGit, gitCandidates } from '../../../src/services/git-executable.ts';
import { gitEnv } from '../../../src/services/git-run.ts';

const GIT = await findGit(gitCandidates(process.env, process.platform, homedir()));
const windows = process.platform === 'win32';

// The developer's global and system config stay out, so a global blame.ignoreRevsFile cannot change what a test counts.
const ISOLATED = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' };
const ENV = { ...gitEnv(process.env), ...ISOLATED };

const gitBlame = async (path: string, text: string, version: number, previous: string | null) =>
  blame(GIT ?? 'git', path, text, version, previous, ENV);

// Every Git-backed test passes vacuously without Git, except in CI, where a missing Git is a broken lookup.
const test = (name: string, body: () => void | Promise<void>): void => {
  plainTest(name, async () => {
    if (GIT === null) {
      assert.ok((process.env.CI ?? '') === '', 'Git was not found, and CI must have it');
      return;
    }
    await body();
  });
};

const ADA = { email: 'ada@example.org', name: 'Ada Example' };
const GRACE = { email: 'grace@example.org', name: 'Grace Sample' };

const runGit = (cwd: string, who: { name: string; email: string }, ...args: string[]): string =>
  execFileSync(
    GIT ?? 'git',
    [
      '-c',
      `user.name=${who.name}`,
      '-c',
      `user.email=${who.email}`,
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.autocrlf=false',
      ...args,
    ],
    { cwd, encoding: 'utf8', env: { ...process.env, ...ISOLATED } }
  );

const commitFile = async (
  cwd: string,
  who: { name: string; email: string },
  name: string,
  text: string
): Promise<void> => {
  await writeFile(join(cwd, name), text);
  runGit(cwd, who, 'add', '--', name);
  runGit(cwd, who, 'commit', '-qm', `change ${name}`);
};

const withRepo = async (body: (cwd: string) => Promise<void>): Promise<void> => {
  const cwd = await mkdtemp(join(tmpdir(), 'phpantom-blame-'));
  try {
    runGit(cwd, ADA, 'init', '-q', '-b', 'main');
    await body(cwd);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
};

test('blame names each line author and leaves edits uncommitted', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\ntwo\nthree\n');
    await commitFile(cwd, GRACE, 'a.php', 'one\nTWO\nthree\n');
    const head = runGit(cwd, ADA, 'rev-parse', 'HEAD').trim();
    const answer = await gitBlame(join(cwd, 'a.php'), 'one\nTWO\nthree\nfour\n', 7, null);
    assert.ok(answer && 'authors' in answer);
    assert.equal(answer.id, `${head}:7`);
    assert.equal(answer.version, 7);
    assert.equal(answer.authors.length, 2);
    const ada = answer.authors.indexOf(ADA.name);
    const grace = answer.authors.indexOf(GRACE.name);
    assert.deepEqual(answer.lines, [ada, grace, ada, -1]);
    assert.equal(answer.times[3], 0);
    assert.ok((answer.times[0] ?? 0) > 0);
  });
});

test('an unchanged id answers the id alone', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const first = await gitBlame(join(cwd, 'a.php'), 'one\n', 1, null);
    assert.ok(first);
    assert.deepEqual(await gitBlame(join(cwd, 'a.php'), 'one\n', 1, first.id), { id: first.id });
  });
});

test('CRLF text blames one entry per line', async () => {
  await withRepo(async (cwd) => {
    const text = 'one\r\ntwo\r\nthree\r\n';
    await commitFile(cwd, ADA, 'a.php', text);
    const answer = await gitBlame(join(cwd, 'a.php'), text, 1, null);
    assert.ok(answer && 'lines' in answer);
    assert.equal(answer.lines.length, 3);
    assert.deepEqual(answer.lines, [0, 0, 0]);
  });
});

test('a missing ignoreRevsFile does not stop the blame', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    runGit(cwd, ADA, 'config', 'blame.ignoreRevsFile', 'does-not-exist');
    const answer = await gitBlame(join(cwd, 'a.php'), 'one\n', 1, null);
    assert.ok(answer && 'lines' in answer);
    assert.deepEqual(answer.lines, [0]);
  });
});

test('null for an untracked file, an unborn HEAD, a file outside Git and a huge file', async () => {
  await withRepo(async (cwd) => {
    await writeFile(join(cwd, 'u.php'), 'x\n');
    assert.equal(await gitBlame(join(cwd, 'u.php'), 'x\n', 1, null), null);
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    assert.equal(await gitBlame(join(cwd, 'u.php'), 'x\n', 1, null), null);
    const huge = 'x\n'.repeat(BLAME_MAX_LINES + 1);
    assert.equal(await gitBlame(join(cwd, 'a.php'), huge, 1, null), null);
  });
  const unborn = await mkdtemp(join(tmpdir(), 'phpantom-blame-'));
  const outside = await mkdtemp(join(tmpdir(), 'phpantom-blame-'));
  try {
    runGit(unborn, ADA, 'init', '-q', '-b', 'main');
    await writeFile(join(unborn, 'a.php'), 'x\n');
    runGit(unborn, ADA, 'add', '--', 'a.php');
    assert.equal(await gitBlame(join(unborn, 'a.php'), 'x\n', 1, null), null);
    await writeFile(join(outside, 'a.php'), 'x\n');
    assert.equal(await gitBlame(join(outside, 'a.php'), 'x\n', 1, null), null);
  } finally {
    await rm(unborn, { force: true, recursive: true });
    await rm(outside, { force: true, recursive: true });
  }
});

test('null for a name HEAD holds as a symlink, without a blame', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const log = join(cwd, 'calls.log');
    const wrapper = join(cwd, 'git-wrapper.sh');
    await writeFile(wrapper, `#!/bin/sh\necho "$@" >> "${log}"\nexec "${GIT}" "$@"\n`, {
      mode: 0o755,
    });
    const text = 'one\ntwo\n';
    await commitFile(cwd, ADA, 'real.php', text);
    await symlink('real.php', join(cwd, 'link.php'));
    runGit(cwd, ADA, 'add', '--', 'link.php');
    runGit(cwd, ADA, 'commit', '-qm', 'link');
    assert.equal(await blame(wrapper, join(cwd, 'link.php'), text, 1, null, ENV), null);
    const calls = (await readFile(log, 'utf8')).split('\n').filter((l) => l.includes(' blame '));
    assert.equal(calls.length, 0);
    const real = await gitBlame(join(cwd, 'real.php'), text, 1, null);
    assert.ok(real && 'lines' in real);
    assert.deepEqual(real.lines, [0, 0]);
  });
});

test('emails never appear', async () => {
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\ntwo\n');
    await commitFile(cwd, GRACE, 'a.php', 'one\nTWO\n');
    const answer = await gitBlame(join(cwd, 'a.php'), 'one\nTWO\n', 1, null);
    assert.ok(answer);
    const json = JSON.stringify(answer);
    assert.equal(json.includes(ADA.email), false);
    assert.equal(json.includes(GRACE.email), false);
  });
});

test('textconv is off', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const marker = join(cwd, 'marker');
    const script = join(cwd, 'hook.sh');
    await writeFile(script, `#!/bin/sh\necho ran > "${marker}"\ncat "$1"\n`, { mode: 0o755 });
    await writeFile(join(cwd, '.gitattributes'), '*.php diff=x\n');
    runGit(cwd, ADA, 'add', '--', '.gitattributes');
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    runGit(cwd, ADA, 'config', 'diff.x.textconv', script);
    const answer = await gitBlame(join(cwd, 'a.php'), 'one\n', 1, null);
    assert.ok(answer && 'lines' in answer);
    assert.equal(existsSync(marker), false);
  });
});

test('a clean filter and a process filter do not run, and the blame still answers', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const marker = join(cwd, 'marker');
    const script = join(cwd, 'hook.sh');
    await writeFile(script, `#!/bin/sh\necho ran > "${marker}"\ncat\n`, { mode: 0o755 });
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    await writeFile(join(cwd, '.git', 'info', 'attributes'), '*.php filter=x.y\n');
    runGit(cwd, ADA, 'config', 'filter.x.y.clean', script);
    runGit(cwd, ADA, 'config', 'filter.x.y.process', script);
    runGit(cwd, ADA, 'config', 'filter.x.y.required', 'true');
    const answer = await gitBlame(join(cwd, 'a.php'), 'one\n', 1, null);
    assert.ok(answer && 'lines' in answer);
    assert.deepEqual(answer.lines, [0]);
    assert.equal(existsSync(marker), false);
  });
});

test('a filter driver with an empty name does not run, and the blame still answers', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const marker = join(cwd, 'marker');
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    await writeFile(join(cwd, '.gitattributes'), '*.php filter=\n');
    runGit(cwd, ADA, 'config', 'filter..clean', `touch "${marker}"; cat`);
    runGit(cwd, ADA, 'config', 'filter..process', `touch "${marker}"; cat`);
    runGit(cwd, ADA, 'config', 'filter..required', 'true');
    const answer = await gitBlame(join(cwd, 'a.php'), 'one\n', 1, null);
    assert.ok(answer && 'lines' in answer);
    assert.deepEqual(answer.lines, [0]);
    assert.equal(existsSync(marker), false);
  });
});

test('a filter driver whose name holds an equals sign refuses the blame', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const marker = join(cwd, 'marker');
    const script = join(cwd, 'hook.sh');
    await writeFile(script, `#!/bin/sh\necho ran > "${marker}"\ncat\n`, { mode: 0o755 });
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    await writeFile(join(cwd, '.git', 'info', 'attributes'), '*.php filter=a=b\n');
    runGit(cwd, ADA, 'config', 'filter.a=b.clean', script);
    runGit(cwd, ADA, 'config', 'filter.a=b.process', script);
    assert.equal(await gitBlame(join(cwd, 'a.php'), 'one\n', 1, null), null);
    assert.equal(existsSync(marker), false);
  });
});

test('an untracked file runs blame once', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const log = join(cwd, 'calls.log');
    const wrapper = join(cwd, 'git-wrapper.sh');
    await writeFile(wrapper, `#!/bin/sh\necho "$@" >> "${log}"\nexec "${GIT}" "$@"\n`, {
      mode: 0o755,
    });
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    await writeFile(join(cwd, 'u.php'), 'x\n');
    assert.equal(await blame(wrapper, join(cwd, 'u.php'), 'x\n', 1, null, ENV), null);
    const calls = (await readFile(log, 'utf8')).split('\n').filter((l) => l.includes(' blame '));
    assert.equal(calls.length, 1);
  });
});

// A Git that runs the real one, except for the command matching `pattern`, which it kills (as a timeout or the output cap would).
const killingGit = async (cwd: string, pattern: string): Promise<string> => {
  const wrapper = join(cwd, 'git-killer.sh');
  await writeFile(
    wrapper,
    `#!/bin/sh\ncase "$*" in\n  ${pattern}) kill -9 $$ ;;\nesac\nexec "${GIT}" "$@"\n`,
    { mode: 0o755 }
  );
  return wrapper;
};

test('a blame Git cannot finish rejects rather than answering null', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const git = await killingGit(cwd, "*' blame '*");
    await assert.rejects(blame(git, join(cwd, 'a.php'), 'one\n', 1, null, ENV));
  });
});

test('a retry without the ignore list that Git cannot finish rejects too', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    runGit(cwd, ADA, 'config', 'blame.ignoreRevsFile', 'does-not-exist');
    const git = await killingGit(cwd, "*' --no-ignore-revs-file '*");
    await assert.rejects(blame(git, join(cwd, 'a.php'), 'one\n', 1, null, ENV));
  });
});

test('a lookup before the blame that Git cannot finish rejects rather than answering null', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    for (const pattern of ["*' rev-parse '*", "*' ls-tree '*", "*' --get-regexp '*"]) {
      const git = await killingGit(cwd, pattern);
      await assert.rejects(blame(git, join(cwd, 'a.php'), 'one\n', 1, null, ENV));
    }
  });
});

test('a config lookup that exits with an error answers null without a blame', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const log = join(cwd, 'calls.log');
    // Exits 2, as Git does for an invalid key or an option it does not know.
    const wrapper = join(cwd, 'git-config-fails.sh');
    await writeFile(
      wrapper,
      `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in\n  *' --get-regexp '*) exit 2 ;;\nesac\nexec "${GIT}" "$@"\n`,
      { mode: 0o755 }
    );
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    assert.equal(await blame(wrapper, join(cwd, 'a.php'), 'one\n', 1, null, ENV), null);
    const calls = (await readFile(log, 'utf8')).split('\n').filter((l) => l.includes(' blame '));
    assert.equal(calls.length, 0);
  });
});

const HASH_A = 'a'.repeat(40);
const HASH_B = 'b'.repeat(40);

test('parseBlame reads a commit header once and reuses it', () => {
  const porcelain = [
    `${HASH_A} 1 1 2`,
    'author Ada Example',
    'author-mail <ada@example.org>',
    'author-time 100',
    'summary first',
    'filename a.php',
    '\tone',
    `${HASH_A} 2 2`,
    '\ttwo',
    `${HASH_B} 3 3 1`,
    'author Grace Sample',
    'author-time 200',
    'filename a.php',
    '\tthree',
    '',
  ].join('\n');
  assert.deepEqual(parseBlame(porcelain, 3), {
    authors: ['Ada Example', 'Grace Sample'],
    lines: [0, 0, 1],
    times: [100, 100, 200],
  });
});

test('parseBlame treats an all-zero hash as uncommitted and pads a short output', () => {
  for (const zeros of ['0'.repeat(40), '0'.repeat(64)]) {
    const porcelain = [
      `${zeros} 1 1 1`,
      'author Not Committed Yet',
      'author-time 300',
      '\tone',
      '',
    ].join('\n');
    assert.deepEqual(parseBlame(porcelain, 3), {
      authors: [],
      lines: [-1, -1, -1],
      times: [0, 0, 0],
    });
  }
});

test('parseBlame keeps a content line that looks like a header', () => {
  const porcelain = [
    `${HASH_A} 1 1 1`,
    'author Ada Example',
    'author-time 100',
    `\t${HASH_B} 9 9 9`,
    '',
  ].join('\n');
  assert.deepEqual(parseBlame(porcelain, 1), {
    authors: ['Ada Example'],
    lines: [0],
    times: [100],
  });
});
