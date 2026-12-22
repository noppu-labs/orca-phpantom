import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { devNull, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test as plainTest } from 'orca/testing';

import { NOT_COMMITTED } from '../../../src/constants/blame.ts';
import { atLeast } from '../../../src/services/binary/find.ts';
import {
  BLAME_MAX_LINES,
  CONTENTS_WITH_REVISION,
  gitBlame as blame,
  parseBlame,
} from '../../../src/services/git-blame.ts';
import { findGit, gitCandidates } from '../../../src/services/git-executable.ts';
import { gitEnv } from '../../../src/services/git-run.ts';

const GIT = await findGit(gitCandidates(process.env, process.platform, homedir()));
const windows = process.platform === 'win32';
// Whether the Git these tests run takes `--contents` with a revision; Apple's Git 2.39, for one, does not.
const REAL_GIT_VERSION =
  GIT === null
    ? undefined
    : /^git version (?<version>\d+\.\d+\.\d+)/u.exec(
        execFileSync(GIT, ['--version'], { encoding: 'utf8' })
      )?.groups?.version;
const NAMES_REVISION =
  REAL_GIT_VERSION !== undefined && atLeast(REAL_GIT_VERSION, CONTENTS_WITH_REVISION);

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

interface FilterDriverCase {
  driver: string;
  attributes: string;
  line: string;
  config: (hook: { script: string; marker: string }) => Record<string, string>;
  lines: number[] | null;
}

// The attributes name the driver only after a.php is committed, so only the blame could run the driver and leave the marker.
const blameWithFilterDriver = async (setup: FilterDriverCase): Promise<void> => {
  if (windows) return;
  await withRepo(async (cwd) => {
    const marker = join(cwd, 'marker');
    const script = join(cwd, 'hook.sh');
    await writeFile(script, `#!/bin/sh\necho ran > "${marker}"\ncat\n`, { mode: 0o755 });
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    await writeFile(join(cwd, setup.attributes), setup.line);
    for (const [key, value] of Object.entries(setup.config({ marker, script }))) {
      runGit(cwd, ADA, 'config', `filter.${setup.driver}.${key}`, value);
    }
    const answer = await gitBlame(join(cwd, 'a.php'), 'one\n', 1, null);
    if (setup.lines === null) {
      assert.equal(answer, null);
    } else {
      assert.ok(answer && 'lines' in answer);
      assert.deepEqual(answer.lines, setup.lines);
    }
    assert.equal(existsSync(marker), false);
  });
};

test('a clean filter and a process filter do not run, and the blame still answers', () =>
  blameWithFilterDriver({
    driver: 'x.y',
    attributes: '.git/info/attributes',
    line: '*.php filter=x.y\n',
    config: ({ script }) => ({ clean: script, process: script, required: 'true' }),
    lines: [0],
  }));

test('a filter driver with an empty name does not run, and the blame still answers', () =>
  blameWithFilterDriver({
    driver: '',
    attributes: '.gitattributes',
    line: '*.php filter=\n',
    config: ({ marker }) => ({
      clean: `touch "${marker}"; cat`,
      process: `touch "${marker}"; cat`,
      required: 'true',
    }),
    lines: [0],
  }));

test('a filter driver whose name holds an equals sign refuses the blame', () =>
  blameWithFilterDriver({
    driver: 'a=b',
    attributes: '.git/info/attributes',
    line: '*.php filter=a=b\n',
    config: ({ script }) => ({ clean: script, process: script }),
    lines: null,
  }));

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

// A Git that runs the real one, except that it records every `blame` call (its arguments and LC_ALL, one call per line) in `log`.
// `version` answers `--version`; `firstVersion` runs as a shell command before the first `--version` (it may exit);
// `beforeBlame` runs as a shell command just before the first blame, as a commit would.
const spyingGit = async (
  cwd: string,
  options: { beforeBlame?: string; firstVersion?: string; version?: string } = {}
): Promise<{ git: string; calls: () => Promise<string[]> }> => {
  const log = join(cwd, 'blame-calls.log');
  const marker = join(cwd, 'blame-hook-ran');
  // Each Git has its own path, since the version is kept per path.
  const wrapper = join(cwd, `git-spy-${options.version ?? 'real'}.sh`);
  const version =
    options.version === undefined
      ? ''
      : `case "$*" in *' --version'*) echo "git version ${options.version}"; exit 0 ;; esac\n`;
  const firstVersion =
    options.firstVersion === undefined
      ? ''
      : `case "$*" in *' --version'*) ${options.firstVersion} ;; esac\n`;
  const hook =
    options.beforeBlame === undefined
      ? ''
      : `[ -e "${marker}" ] || { : > "${marker}"; ${options.beforeBlame}; }\n`;
  await writeFile(
    wrapper,
    `#!/bin/sh\n${firstVersion}${version}case "$*" in\n  *' blame '*)\n    echo "LC_ALL=$LC_ALL $*" >> "${log}"\n    ${hook}  ;;\nesac\nexec "${GIT}" "$@"\n`,
    { mode: 0o755 }
  );
  return {
    calls: async () =>
      existsSync(log)
        ? (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '')
        : [],
    git: wrapper,
  };
};

const IGNORE_RETRY = '--no-ignore-revs-file';
const RUNNING_AS_ROOT = process.getuid?.() === 0;

test('an ignoreRevsFile Git cannot read or parse costs one retry, and the blame answers', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const head = runGit(cwd, ADA, 'rev-parse', 'HEAD').trim();
    await mkdir(join(cwd, 'dir'));
    await writeFile(join(cwd, 'bad-hash'), 'not-a-hash\n');
    await writeFile(join(cwd, 'locked'), 'x\n');
    await chmod(join(cwd, 'locked'), 0o000);
    const values = ['missing', 'dir', 'bad-hash', ...(RUNNING_AS_ROOT ? [] : ['locked'])];
    for (const value of values) {
      runGit(cwd, ADA, 'config', 'blame.ignoreRevsFile', value);
      const spy = await spyingGit(cwd);
      const answer = await blame(spy.git, join(cwd, 'a.php'), 'one\n', 1, null, ENV);
      assert.ok(answer && 'lines' in answer, value);
      const calls = await spy.calls();
      assert.equal(calls.length, 2, value);
      assert.ok(!calls[0]?.includes(IGNORE_RETRY), value);
      assert.ok(calls[1]?.includes(IGNORE_RETRY), value);
      // The retry blames the same named HEAD as the first run; Git older than 2.41 names none in either.
      assert.equal(calls[1]?.includes(` - ${head} -- `), NAMES_REVISION, calls[1]);
      await rm(join(cwd, 'blame-calls.log'));
    }
  });
});

/** How many times blame runs when every blame fails with `message`, through a wrapper around Git. */
async function countBlameRunsWhenItFails(cwd: string, message: string): Promise<number> {
  const log = join(cwd, 'calls.log');
  const wrapper = join(cwd, 'git-fails.sh');
  await writeFile(
    wrapper,
    `#!/bin/sh\ncase "$*" in\n  *' blame '*) echo blame >> "${log}"; echo '${message}' >&2; exit 128 ;;\nesac\nexec "${GIT}" "$@"\n`,
    { mode: 0o755 }
  );
  assert.equal(await blame(wrapper, join(cwd, 'a.php'), 'one\n', 1, null, ENV), null);
  return (await readFile(log, 'utf8')).split('\n').filter((l) => l !== '').length;
}

test('a blame that fails for another reason is not retried', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    runGit(cwd, ADA, 'config', 'blame.ignoreRevsFile', 'missing');
    assert.equal(await countBlameRunsWhenItFails(cwd, 'fatal: cannot read the object'), 1);
  });
});

test('a failing blame with no ignoreRevsFile is not retried either', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    assert.equal(
      await countBlameRunsWhenItFails(cwd, 'fatal: could not open object name list: x'),
      1
    );
  });
});

test('the blame reads Git messages in the C locale, so the ignore-list retry can recognise them', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const spy = await spyingGit(cwd);
    await blame(spy.git, join(cwd, 'a.php'), 'one\n', 1, null, { ...ENV, LC_ALL: 'de_DE.UTF-8' });
    assert.ok((await spy.calls())[0]?.startsWith('LC_ALL=C '));
  });
});

test('a relative ignoreRevsFile is read from the repository top', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const ignored = runGit(cwd, ADA, 'rev-parse', 'HEAD').trim();
    await mkdir(join(cwd, 'sub'));
    await commitFile(cwd, ADA, 'sub/b.php', 'one\n');
    await commitFile(cwd, ADA, '.git-blame-ignore-revs', `${ignored}\n`);
    runGit(cwd, ADA, 'config', 'blame.ignoreRevsFile', '.git-blame-ignore-revs');
    const spy = await spyingGit(cwd);
    const answer = await blame(spy.git, join(cwd, 'sub', 'b.php'), 'one\n', 1, null, ENV);
    assert.ok(answer && 'lines' in answer);
    // Read from sub/, the name would be missing and cost a retry without the list.
    const calls = await spy.calls();
    assert.equal(calls.length, 1, calls.join('\n'));
    assert.ok(!calls[0]?.includes(IGNORE_RETRY), calls[0]);
  });
});

test('a blame names the HEAD it reports, even when a commit lands before Git runs it', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const first = runGit(cwd, ADA, 'rev-parse', 'HEAD').trim();
    const commit = `cd "${cwd}" && printf 'one\\ntwo\\n' > a.php && "${GIT}" -c user.name=G -c user.email=g@example.org -c commit.gpgsign=false commit -qam two`;
    const spy = await spyingGit(cwd, { beforeBlame: commit });
    const answer = await blame(spy.git, join(cwd, 'a.php'), 'one\ntwo\n', 1, null, ENV);
    assert.ok(answer && 'lines' in answer);
    assert.equal(answer.id, `${first}:1`);
    const [call] = await spy.calls();
    if (!NAMES_REVISION) {
      // Older Git blames whatever HEAD is when it runs; the named HEAD needs 2.41.
      assert.ok(call !== undefined && !call.includes(first), call);
      return;
    }
    // The commit landed, so the second line is the second commit's only when Git blamed the moved HEAD.
    assert.ok(call?.includes(` - ${first} -- `), call);
    assert.deepEqual(answer.lines, [0, NOT_COMMITTED]);
  });
});

test('a Git older than 2.41 blames without a revision, as before', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const first = runGit(cwd, ADA, 'rev-parse', 'HEAD').trim();
    for (const version of ['2.40.1', '2.39.5 (Apple Git-154)']) {
      const spy = await spyingGit(cwd, { version });
      const answer = await blame(spy.git, join(cwd, 'a.php'), 'one\n', 1, null, ENV);
      assert.ok(answer && 'lines' in answer, version);
      const [call] = await spy.calls();
      assert.ok(call && !call.includes(first), version);
      await rm(join(cwd, 'blame-calls.log'));
    }
    for (const version of [CONTENTS_WITH_REVISION, '2.54.0 (Apple Git-157)', '2.43.0.windows.1']) {
      const spy = await spyingGit(cwd, { version });
      await blame(spy.git, join(cwd, 'a.php'), 'one\n', 1, null, ENV);
      const [call] = await spy.calls();
      assert.ok(call?.includes(` - ${first} -- `), version);
      await rm(join(cwd, 'blame-calls.log'));
    }
  });
});

test('the Git version is read once per Git', async () => {
  if (windows) return;
  await withRepo(async (cwd) => {
    await commitFile(cwd, ADA, 'a.php', 'one\n');
    const log = join(cwd, 'versions.log');
    const wrapper = join(cwd, 'git-count.sh');
    await writeFile(
      wrapper,
      `#!/bin/sh\ncase "$*" in *' --version'*) echo v >> "${log}" ;; esac\nexec "${GIT}" "$@"\n`,
      { mode: 0o755 }
    );
    for (const revision of [1, 2, 3]) {
      await blame(wrapper, join(cwd, 'a.php'), 'one\n', revision, null, ENV);
    }
    assert.equal((await readFile(log, 'utf8')).split('\n').filter((l) => l !== '').length, 1);
  });
});

test('a version Git could not report is asked again on the next blame', async () => {
  if (windows) return;
  // The first `--version` fails, or succeeds with output that names no version.
  for (const firstAnswer of ['exit 1;', 'echo garbage; exit 0;']) {
    await withRepo(async (cwd) => {
      await commitFile(cwd, ADA, 'a.php', 'one\n');
      const head = runGit(cwd, ADA, 'rev-parse', 'HEAD').trim();
      const answered = join(cwd, 'version-answered');
      const asked = join(cwd, 'versions.log');
      const spy = await spyingGit(cwd, {
        firstVersion: `echo v >> "${asked}"; [ -e "${answered}" ] || { : > "${answered}"; ${firstAnswer} }`,
      });
      for (const [revision, named] of [
        [1, false],
        [2, NAMES_REVISION],
      ] as const) {
        const answer = await blame(spy.git, join(cwd, 'a.php'), 'one\n', revision, null, ENV);
        assert.ok(answer && 'lines' in answer, `${firstAnswer} ${revision}`);
        const calls = await spy.calls();
        assert.equal(calls.at(-1)?.includes(` - ${head} -- `), named, calls.at(-1));
      }
      const versions = (await readFile(asked, 'utf8')).split('\n').filter((line) => line !== '');
      assert.equal(versions.length, 2, firstAnswer);
    });
  }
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
