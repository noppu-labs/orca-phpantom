import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, test } from 'orca/testing';

import { findGit, gitCandidates } from '../../../src/services/git-executable.ts';
import { at, openWhole, setup } from '../../helpers/worker.ts';

// The fake Gits' answer to ls-tree: a regular blob at the asked name.
const LS_TREE = `printf '100644 blob ${'b'.repeat(40)}\\tA.php\\0'`;

// A Git that knows one commit, no config keys, and blames every line as not committed.
const blamingGit = (bin: string): string => {
  const git = join(bin, 'git');
  writeFileSync(
    git,
    `#!/bin/sh\ncase "$*" in\n  *' rev-parse '*) echo ${'a'.repeat(40)} ;;\n  *' ls-tree '*) ${LS_TREE} ;;\n  *' config '*) exit 1 ;;\n  *' blame '*) cat > /dev/null ;;\n  *) exit 2 ;;\nesac\n`,
    { mode: 0o755 }
  );
  return git;
};

test('gitBaseline logs once and answers null when Git is missing', async () => {
  let probes = 0;
  const { worker, app, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const ask = () => app.git.gitBaseline({ docId: 'd1', session: status.session, previous: null });
  assert.equal(await ask(), null);
  assert.equal(await ask(), null);
  assert.equal(probes, 1);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 1);
});

test('gitBlame answers detached for a stale session or an unknown document', async () => {
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => null,
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(await app.git.gitBlame({ docId: 'd1', session: 'old', previous: null }), {
    detached: true,
  });
  assert.deepEqual(
    await app.git.gitBlame({ docId: 'nope', session: status.session, previous: null }),
    { detached: true }
  );
});

test('a blame Git cannot finish rejects the gitBlame request', async () => {
  if (process.platform === 'win32') return;
  // A Git whose blame is killed, as a timeout or the output cap would kill it.
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  const git = join(bin, 'git');
  writeFileSync(
    git,
    `#!/bin/sh\ncase "$*" in\n  *' rev-parse '*) echo ${'a'.repeat(40)} ;;\n  *' ls-tree '*) ${LS_TREE} ;;\n  *' config '*) exit 1 ;;\n  *) kill -9 $$ ;;\nesac\n`,
    { mode: 0o755 }
  );
  try {
    const { worker, app } = await setup({
      files: { 'a/A.php': '<?php // ok\n' },
      findGit: async () => git,
    });
    const status = await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text: '<?php // ok\n',
    });
    await assert.rejects(
      app.git.gitBlame({ docId: 'd1', session: status.session, previous: null })
    );
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

test('after a resync, edits that bring the version back to the stored one still get a full blame', async () => {
  if (process.platform === 'win32') return;
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  try {
    const git = blamingGit(bin);
    const { worker, app } = await setup({
      files: { 'a/A.php': '<?php // ok\n' },
      findGit: async () => git,
    });
    const open = async (text: string, resync?: true) =>
      openWhole(worker, {
        docId: 'd1',
        language: 'php',
        workspaceId: 'ws-a',
        text,
        ...(resync ? { resync } : {}),
      });
    const status = await open('<?php // ok\n');
    const change = async (version: number, text: string, length: number) =>
      worker.request('phpantom.change', {
        docId: 'd1',
        session: status.session,
        version,
        changes: [{ range: { start: at(0, 0), end: at(0, 0) }, text }],
        length,
      });
    assert.deepEqual(await change(2, 'x', 13), { ok: true });
    const blame = async (previous: string | null) =>
      app.git.gitBlame({ docId: 'd1', session: status.session, previous });
    const first = await blame(null);
    assert.ok(first && 'lines' in first);
    // The resync restarts the editor's versions at 1; one edit brings them back to 2, over other text.
    await open('<?php // edited\n', true);
    assert.deepEqual(await change(2, 'y', 17), { ok: true });
    const second = await blame(first.id);
    assert.ok(second && 'lines' in second, JSON.stringify(second));
    assert.notEqual(second.id, first.id);
    assert.deepEqual(await blame(second.id), { id: second.id });
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

test('gitBlame answers detached, without running Git, for a document waiting for its resync', async () => {
  let probes = 0;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  // A wrong length: the worker's copy is no longer the editor's text.
  assert.deepEqual(
    await worker.request('phpantom.change', {
      docId: 'd1',
      session: status.session,
      version: 2,
      changes: [{ range: { start: at(0, 0), end: at(0, 0) }, text: 'x' }],
      length: 99,
    }),
    { resync: true }
  );
  assert.deepEqual(
    await app.git.gitBlame({ docId: 'd1', session: status.session, previous: null }),
    { detached: true }
  );
  assert.equal(probes, 0);
});

test('gitBlame answers detached when the document detaches or needs a resync during the first Git lookup', async () => {
  if (process.platform === 'win32') return;
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  try {
    const git = blamingGit(bin);
    let found: (path: string) => void = () => undefined;
    const lookup = new Promise<string>((resolve) => {
      found = resolve;
    });
    const { worker, app } = await setup({
      files: { 'a/A.php': '<?php // ok\n' },
      findGit: async () => lookup,
    });
    const open = async (docId: string) =>
      openWhole(worker, { docId, language: 'php', workspaceId: 'ws-a', text: '<?php // ok\n' });
    const first = await open('d1');
    const second = await open('d2');
    const resynced = app.git.gitBlame({ docId: 'd1', session: first.session, previous: null });
    const closed = app.git.gitBlame({ docId: 'd2', session: second.session, previous: null });
    assert.deepEqual(
      await worker.request('phpantom.change', {
        docId: 'd1',
        session: first.session,
        version: 2,
        changes: [{ range: { start: at(0, 0), end: at(0, 0) }, text: 'x' }],
        length: 99,
      }),
      { resync: true }
    );
    await worker.request('phpantom.close', { docId: 'd2' });
    found(git);
    assert.deepEqual(await resynced, { detached: true });
    assert.deepEqual(await closed, { detached: true });
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

test('gitBlame answers null when the answer would not fit in an Orca answer', async () => {
  if (process.platform === 'win32') return;
  const bin = mkdtempSync(join(tmpdir(), 'phpantom-git-'));
  try {
    // One commit per line, each by an author with a long name: over 900 KiB of names.
    const lines = 1000;
    const porcelain = Array.from({ length: lines }, (_, index) => {
      const hash = (index + 1).toString(16).padStart(40, '0');
      return `${hash} 1 ${index + 1} 1\nauthor ${String(index).padEnd(1000, 'n')}\nauthor-time 1\n\tx\n`;
    }).join('');
    writeFileSync(join(bin, 'blame.txt'), porcelain);
    const git = join(bin, 'git');
    writeFileSync(
      git,
      `#!/bin/sh\ncase "$*" in\n  *' rev-parse '*) echo ${'a'.repeat(40)} ;;\n  *' ls-tree '*) ${LS_TREE} ;;\n  *' config '*) exit 1 ;;\n  *' blame '*) cat > /dev/null; cat "${join(bin, 'blame.txt')}" ;;\n  *) exit 2 ;;\nesac\n`,
      { mode: 0o755 }
    );
    const text = 'x\n'.repeat(lines);
    const { worker, app } = await setup({
      files: { 'a/A.php': text },
      findGit: async () => git,
    });
    const status = await openWhole(worker, {
      docId: 'd1',
      language: 'php',
      workspaceId: 'ws-a',
      text,
    });
    assert.equal(
      await app.git.gitBlame({ docId: 'd1', session: status.session, previous: null }),
      null
    );
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

test('gitBlame shares the single missing-Git log with gitBaseline', async () => {
  let probes = 0;
  const { worker, app, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const input = { docId: 'd1', session: status.session, previous: null };
  assert.equal(await app.git.gitBaseline(input), null);
  assert.equal(await app.git.gitBlame(input), null);
  assert.equal(probes, 1);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 1);
});

test('a rejecting Git lookup answers null and logs once', async () => {
  const { worker, app, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      throw new Error('lookup failed');
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const ask = () => app.git.gitBaseline({ docId: 'd1', session: status.session, previous: null });
  assert.equal(await ask(), null);
  assert.equal(await ask(), null);
  assert.equal(logs.filter((line) => line.includes('Git not found')).length, 1);
});

test('gitBaseline answers detached for a stale session or an unknown document', async () => {
  let probes = 0;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    findGit: async () => {
      probes += 1;
      return null;
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  assert.deepEqual(await app.git.gitBaseline({ docId: 'd1', session: 'old', previous: 'a' }), {
    detached: true,
  });
  assert.deepEqual(
    await app.git.gitBaseline({ docId: 'nope', session: status.session, previous: null }),
    { detached: true }
  );
  await app.commands.restart();
  assert.deepEqual(
    await app.git.gitBaseline({ docId: 'd1', session: status.session, previous: 'a' }),
    { detached: true }
  );
  assert.equal(probes, 0);
});

test('gitBaseline answers the committed text of an attached document', async () => {
  const git = await findGit(gitCandidates(process.env, process.platform, homedir()));
  if (git === null) return;
  const text = '<?php // committed\n';
  const { worker, app, docs, dir } = await setup({
    files: { 'a/A.php': text, 'a/composer.json': '{}' },
    findGit: async () => git,
  });
  const run = (...args: string[]) =>
    execFileSync(
      git,
      [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.org',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: join(dir, 'a') }
    );
  run('init', '-q');
  run('add', '--', 'A.php');
  run('commit', '-qm', 'first');
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text,
  });
  assert.equal(status.state, 'ready');
  assert.ok(docs['a/A.php']);
  const answer = await app.git.gitBaseline({
    docId: 'd1',
    session: status.session,
    previous: null,
  });
  assert.ok(answer !== null && !('detached' in answer));
  assert.equal(answer.text, text);
  // The editor holds that text already, so only its id comes back.
  assert.deepEqual(
    await app.git.gitBaseline({ docId: 'd1', session: status.session, previous: answer.id }),
    { id: answer.id }
  );
});
