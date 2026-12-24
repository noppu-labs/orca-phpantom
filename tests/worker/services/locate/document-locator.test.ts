import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { assert, test } from 'orca/testing';

import {
  DocumentLocator,
  type OpenInput,
} from '../../../../src/services/locate/document-locator.ts';
import type { WorkspaceRow } from '../../../../src/services/locate/workspaces.ts';

function openInput(workspaceId: string | null): OpenInput {
  return {
    branch: null,
    chunk: '',
    displayName: null,
    docId: 'd1',
    index: 0,
    language: 'php',
    last: true,
    workspaceId,
  };
}

test('a workspace missing from the list is asked for once more', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-locator-')));
  try {
    for (const [relative, text] of Object.entries({
      'a/A.php': '<?php // a\n',
      'b/A.php': '<?php // same\n',
    })) {
      const path = join(dir, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const a: WorkspaceRow = {
      branch: 'main',
      hostId: 'local',
      id: 'ws-a',
      name: 'a',
      path: join(dir, 'a'),
    };
    const b: WorkspaceRow = {
      branch: 'feat',
      hostId: 'local',
      id: 'ws-new',
      name: 'b',
      path: join(dir, 'b'),
    };
    const calls: boolean[] = [];
    const locator = new DocumentLocator({
      listWorkspaces: async (options) => {
        calls.push(options?.fresh === true);
        return options?.fresh === true ? [a, b] : [a];
      },
      openPaths: () => [],
      pendingPaths: () => [],
    });
    const result = await locator.locate(openInput('ws-new'), '<?php // same\n');
    assert.equal(result.found, true);
    if (!result.found) return;
    assert.equal(result.path, join(dir, 'b', 'A.php'));
    assert.equal(result.root, join(dir, 'b'));
    assert.equal(result.workspace.id, 'ws-new');
    assert.deepEqual(calls, [false, true]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test('a file outside every workspace is single-file', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-locator-')));
  try {
    for (const [relative, text] of Object.entries({
      'a/A.php': '<?php // a\n',
      'outside/X.php': '<?php // outside\n',
    })) {
      const path = join(dir, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const rows: WorkspaceRow[] = [
      { branch: 'main', hostId: 'local', id: 'ws-a', name: 'a', path: join(dir, 'a') },
    ];
    const locator = new DocumentLocator({
      listWorkspaces: async () => rows,
      openPaths: () => [],
      pendingPaths: () => [],
    });
    assert.deepEqual(await locator.locate(openInput('ws-a'), '<?php // outside\n'), {
      found: false,
      status: { reason: 'no-file', state: 'single-file' },
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test('the 51st path pushes out the oldest, and only that one', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-locator-')));
  try {
    const textFor = (index: number) => `<?php // file ${index}\n`;
    const paths: string[] = [];
    for (let index = 0; index <= 50; index++) {
      const path = join(dir, 'a', 'vendor', 'x', `F${index}.php`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, textFor(index));
      paths.push(path);
    }
    writeFileSync(join(dir, 'a', 'composer.json'), '{}');
    const rows: WorkspaceRow[] = [
      { branch: 'main', hostId: 'local', id: 'ws-a', name: 'a', path: join(dir, 'a') },
    ];
    let pending: string[] = [];
    const locator = new DocumentLocator({
      listWorkspaces: async () => rows,
      openPaths: () => [],
      pendingPaths: () => pending,
    });
    for (let index = 0; index <= 50; index++) {
      pending = [paths[index]];
      const result = await locator.locate(openInput('ws-a'), textFor(index));
      assert.equal(result.found, true, `F${index} was found`);
    }
    pending = [];
    assert.equal((await locator.locate(openInput('ws-a'), textFor(1))).found, true);
    assert.deepEqual(await locator.locate(openInput('ws-a'), textFor(0)), {
      found: false,
      status: { reason: 'no-file', state: 'single-file' },
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
