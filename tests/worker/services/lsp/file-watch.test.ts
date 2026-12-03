import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import {
  FILE_CHANGED,
  FILE_CREATED,
  FILE_DELETED,
  FileWatch,
  acceptedKinds,
  classify,
  kindsOf,
  parseWatchers,
  placeOf,
  type FileEvent,
} from '../../../../src/services/lsp/file-watch.ts';
import type {
  TreeEvent,
  TreeWatchOptions,
  WatchTree,
} from '../../../../src/services/lsp/tree-watch.ts';

/** A Composer project with one PHP file, composer.json and composer.lock. */
function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'phpantom-watch-')));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'vendor', 'composer'), { recursive: true });
  writeFileSync(join(root, 'composer.json'), '{}');
  writeFileSync(join(root, 'composer.lock'), '{}');
  writeFileSync(join(root, 'src', 'A.php'), '<?php');
  return root;
}

const ALL = kindsOf(7);
const CHANGE = kindsOf(2);
const CREATE = kindsOf(1);
const DELETE = kindsOf(4);
const NONE = kindsOf(0);

const PHPANTOM_WATCHERS = [
  { glob: '**/*.php', kinds: ALL },
  { glob: '**/composer.json', kinds: CHANGE },
  { glob: '**/composer.lock', kinds: CHANGE },
  { glob: '**/.phpantom.toml', kinds: ALL },
];

/** A FileWatch over a fake tree: `emit` reports an event, `sent` collects each notification. */
function harness(root: string, overrides: Partial<TreeWatchOptions> = {}) {
  const sent: FileEvent[][] = [];
  const logs: string[] = [];
  const tree = {
    closed: 0,
    started: 0,
    options: null as TreeWatchOptions | null,
    emit: (event: TreeEvent) => {
      tree.options?.onEvent(event);
    },
  };
  const watchTree: WatchTree = (_root, options) => {
    tree.started++;
    tree.options = { ...options, ...overrides };
    return {
      close: () => {
        tree.closed++;
      },
    };
  };
  const watch = new FileWatch({
    composerQuietMs: 250,
    log: (message) => logs.push(message),
    maxWaitMs: 200,
    quietMs: 20,
    root,
    send: (changes) => sent.push(changes),
    watchTree,
  });
  return { logs, sent, tree, watch };
}

const settle = async (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
const uriOf = (root: string, relative: string) => pathToFileURL(join(root, relative)).href;

test('parseWatchers keeps glob strings, defaults the kind to all and masks it', () => {
  assert.deepEqual(
    parseWatchers({
      watchers: [
        { globPattern: '**/*.php' },
        { globPattern: '**/composer.json', kind: 2 },
        { globPattern: '**/x', kind: 255 },
        { globPattern: { baseUri: 'file:///w', pattern: '*.php' } },
        { globPattern: '' },
        'nonsense',
      ],
    }),
    [
      { glob: '**/*.php', kinds: ALL },
      { glob: '**/composer.json', kinds: CHANGE },
      { glob: '**/x', kinds: ALL },
    ]
  );
  assert.deepEqual(parseWatchers(null), []);
  assert.deepEqual(parseWatchers({ watchers: 'x' }), []);
});

test('kindsOf reads the WatchKind bits, and a missing or broken kind as all three', () => {
  assert.deepEqual(kindsOf(5), { change: false, create: true, delete: true });
  assert.deepEqual(kindsOf(undefined), ALL);
  assert.deepEqual(kindsOf(-1), ALL);
  assert.deepEqual(kindsOf(1.5), ALL);
  assert.deepEqual(kindsOf(0), NONE);
});

test('acceptedKinds unites the kinds of every matching watcher', () => {
  const watchers = [
    { glob: '**/*.php', kinds: CREATE },
    { glob: 'src/**', kinds: DELETE },
  ];
  assert.deepEqual(acceptedKinds('src/A.php', watchers), kindsOf(5));
  assert.deepEqual(acceptedKinds('A.php', watchers), CREATE);
  assert.deepEqual(acceptedKinds('composer.json', watchers), NONE);
  assert.deepEqual(
    acceptedKinds('composer.json', [{ glob: '**/composer.json', kinds: CHANGE }]),
    CHANGE
  );
  assert.deepEqual(
    acceptedKinds('a/b.yml.dist', [{ glob: '**/*.{yaml,yml,xml}.dist', kinds: ALL }]),
    ALL
  );
});

test('classify reads a rename of a file that is there as created, or as changed when only that is asked for', () => {
  assert.equal(classify(true, true, ALL), FILE_CREATED);
  assert.equal(classify(true, true, CHANGE), FILE_CHANGED);
  assert.equal(classify(false, true, ALL), FILE_CHANGED);
  assert.equal(classify(false, true, CREATE), FILE_CREATED);
  assert.equal(classify(true, false, ALL), FILE_DELETED);
  assert.equal(classify(false, false, CHANGE), null);
  assert.equal(classify(true, true, DELETE), null);
});

test('placeOf skips the folders the locator skips, and sets vendor/composer apart', () => {
  const hasComposer = (folder: string) => ['', 'packages/lib'].includes(folder);
  assert.equal(placeOf('src/A.php', hasComposer), 'file');
  assert.equal(placeOf('composer.json', hasComposer), 'file');
  assert.equal(placeOf('.phpantom.toml', hasComposer), 'file');
  assert.equal(placeOf('vendor/composer/installed.json', hasComposer), 'composer');
  assert.equal(placeOf('vendor/acme/lib/src/Thing.php', hasComposer), 'skip');
  assert.equal(placeOf('node_modules/x/a.php', hasComposer), 'skip');
  assert.equal(placeOf('.git/index.lock', hasComposer), 'skip');
  assert.equal(placeOf('storage/framework/views/x.php', hasComposer), 'skip');
  assert.equal(placeOf('packages/lib/vendor/y.php', hasComposer), 'skip');
  // Published views are edited by hand: vendor is skipped only beside a composer.json.
  assert.equal(placeOf('resources/views/vendor/mail/a.blade.php', hasComposer), 'file');
  assert.equal(
    placeOf('vendor/composer/installed.json', () => false),
    'file'
  );
});

test('watches only once something is registered, and stops when the last registration goes', () => {
  const root = project();
  try {
    const { tree, watch } = harness(root);
    watch.register('none', []);
    assert.equal(tree.started, 0);
    watch.register('a', PHPANTOM_WATCHERS);
    watch.register('b', [{ glob: '**/*.neon', kinds: ALL }]);
    assert.equal(tree.started, 1);
    watch.unregister('a');
    assert.equal(tree.closed, 0);
    watch.unregister('b');
    assert.equal(tree.closed, 1);
    assert.equal(watch.watching, false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('one notification covers a burst, typed by what is on disk when it is sent', async () => {
  const root = project();
  try {
    const { sent, tree, watch } = harness(root);
    watch.register('a', PHPANTOM_WATCHERS);
    writeFileSync(join(root, 'src', 'B.php'), '<?php');
    tree.emit({ relative: 'src/A.php', type: 'change' });
    tree.emit({ relative: 'src/B.php', type: 'rename' });
    tree.emit({ relative: 'src/Gone.php', type: 'rename' });
    tree.emit({ relative: 'composer.json', type: 'rename' });
    tree.emit({ relative: 'README.md', type: 'change' });
    tree.emit({ relative: 'node_modules/x/a.php', type: 'rename' });
    await settle();
    assert.equal(sent.length, 1);
    assert.deepEqual(
      new Set(sent[0]?.map((change) => `${change.type} ${change.uri}`)),
      new Set([
        `${FILE_CHANGED} ${uriOf(root, 'src/A.php')}`,
        `${FILE_CREATED} ${uriOf(root, 'src/B.php')}`,
        `${FILE_DELETED} ${uriOf(root, 'src/Gone.php')}`,
        // An atomic save of composer.json is a rename; its watcher asks for changes only.
        `${FILE_CHANGED} ${uriOf(root, 'composer.json')}`,
      ])
    );
    watch.close();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a settled vendor/composer is reported as a change to composer.json', async () => {
  const root = project();
  try {
    const { sent, tree, watch } = harness(root);
    watch.register('a', PHPANTOM_WATCHERS);
    tree.emit({ relative: 'vendor/composer/installed.json', type: 'rename' });
    await settle(50);
    tree.emit({ relative: 'vendor/composer/autoload_psr4.php', type: 'change' });
    await settle(50);
    assert.deepEqual(sent, []);
    await settle(500);
    assert.deepEqual(sent, [[{ type: FILE_CHANGED, uri: uriOf(root, 'composer.json') }]]);
    watch.close();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('vendor/composer says nothing when no watcher asks for composer.json changes', async () => {
  const root = project();
  try {
    const { sent, tree, watch } = harness(root);
    watch.register('a', [{ glob: '**/*.php', kinds: ALL }]);
    tree.emit({ relative: 'vendor/composer/installed.json', type: 'rename' });
    await settle(500);
    assert.deepEqual(sent, []);
    watch.close();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a long burst is still sent once the longest wait has passed', async () => {
  const root = project();
  try {
    const { sent, tree, watch } = harness(root);
    watch.register('a', PHPANTOM_WATCHERS);
    const started = Date.now();
    while (Date.now() - started < 320) {
      tree.emit({ relative: 'src/A.php', type: 'change' });
      await settle(10);
    }
    assert.ok(sent.length > 0, 'the burst was never sent');
    watch.close();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('more than a thousand changes go out in several notifications', async () => {
  const root = project();
  try {
    const { sent, tree, watch } = harness(root);
    watch.register('a', PHPANTOM_WATCHERS);
    for (let index = 0; index < 2500; index++) {
      tree.emit({ relative: `src/F${index}.php`, type: 'rename' });
    }
    await settle();
    assert.deepEqual(
      sent.map((changes) => changes.length),
      [1000, 1000, 500]
    );
    watch.close();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('an error stops the watch and is logged; a limit is only logged', async () => {
  const root = project();
  try {
    const { logs, sent, tree, watch } = harness(root);
    watch.register('a', PHPANTOM_WATCHERS);
    tree.options?.onLimit('only the first 3 folders are watched');
    assert.equal(watch.watching, true);
    tree.emit({ relative: 'src/A.php', type: 'change' });
    tree.options?.onError(new Error('EPERM'));
    assert.equal(watch.watching, false);
    assert.equal(tree.closed, 1);
    await settle();
    assert.deepEqual(sent, []);
    assert.equal(logs.length, 2);
    assert.match(logs[0] ?? '', /only part of .*first 3 folders/u);
    assert.match(logs[1] ?? '', /stopped hearing .*EPERM/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('a tree watch that cannot start is logged, and registering after close does nothing', () => {
  const logs: string[] = [];
  const watch = new FileWatch({
    log: (message) => logs.push(message),
    root: '/nowhere',
    send: () => {},
    watchTree: () => {
      throw new Error('ENOENT');
    },
  });
  watch.register('a', PHPANTOM_WATCHERS);
  assert.equal(watch.watching, false);
  assert.match(logs[0] ?? '', /will not hear .*ENOENT/u);
  watch.close();
  watch.register('b', PHPANTOM_WATCHERS);
  assert.equal(logs.length, 1);
});

test('a throw while sending is logged, and the watch keeps going', async () => {
  const root = project();
  try {
    const logs: string[] = [];
    let options: TreeWatchOptions | null = null;
    const watch = new FileWatch({
      log: (message) => logs.push(message),
      quietMs: 20,
      root,
      send: () => {
        throw new Error('pipe closed');
      },
      watchTree: (_root, given) => {
        options = given;
        return { close: () => {} };
      },
    });
    watch.register('a', PHPANTOM_WATCHERS);
    (options as TreeWatchOptions | null)?.onEvent({ relative: 'src/A.php', type: 'change' });
    await settle();
    assert.equal(watch.watching, true);
    assert.match(logs[0] ?? '', /file watch failed .*pipe closed/u);
    watch.close();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
