// Watches a project folder and reports each change under it as a path relative to the root, with `/` between segments.
// On macOS and Windows one native watch covers the whole tree.
// Elsewhere (Linux) a recursive watch costs one inotify watch per folder, vendor and node_modules included, so there each folder the file locator walks gets its own watch, and so does Composer's vendor/composer.

import { existsSync, lstatSync, watch, type FSWatcher } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';

import { COMPOSER_JSON, walksInto } from '../locate/locate.ts';

interface TreeEvent {
  /** `rename`: the path appeared or went away; `change`: its content changed. */
  type: 'change' | 'rename';
  relative: string;
}

interface TreeWatchOptions {
  onEvent: (event: TreeEvent) => void;
  /** The watch stopped working; nothing more will be reported. */
  onError: (error: Error) => void;
  /** Some folders are not watched: past the folder limit, or the system ran out of watches. Reported once. */
  onLimit: (message: string) => void;
  /** Watch the tree with one native recursive watch. Defaults to true on macOS and Windows. */
  recursive?: boolean;
  maxFolders?: number;
  /** Starts the watch on one folder; tests pass their own. Defaults to fs.watch. */
  watchFolder?: WatchFolder;
}

type WatchFolder = (
  path: string,
  listener: (type: string, name: string | null) => void
) => FSWatcher;

interface TreeWatch {
  close: () => void;
}

type WatchTree = (root: string, options: TreeWatchOptions) => TreeWatch;

const NATIVE_RECURSIVE_PLATFORMS = new Set<NodeJS.Platform>(['darwin', 'win32']);
// Why 10,000: a Laravel app without vendor and node_modules has a few hundred folders; a Drupal site a few thousand.
const MAX_FOLDERS = 10_000;
const VENDOR = 'vendor';
const COMPOSER_FOLDER = 'composer';
const OUT_OF_WATCHES = new Set(['ENOSPC', 'EMFILE']);

const toPosix = (path: string): string => (sep === '/' ? path : path.split(sep).join('/'));

const joinRelative = (parent: string, name: string): string =>
  parent === '' ? name : `${parent}/${name}`;

const codeOf = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

/**
 * Whether the folder watch goes into `name` inside `parent`: where the file locator walks, and Composer's
 * vendor/composer, whose files Composer writes last, but nothing else in vendor.
 */
function followsInto(parent: string, name: string, hasComposer: boolean): boolean {
  if (parent === VENDOR) {
    return name === COMPOSER_FOLDER;
  }
  if (parent === '' && hasComposer && name === VENDOR) {
    return true;
  }
  return walksInto(name, hasComposer);
}

function watchRecursively(root: string, options: TreeWatchOptions): TreeWatch {
  const watcher = watch(root, { recursive: true }, (type, filename) => {
    if (filename !== null && filename !== '') {
      options.onEvent({
        relative: toPosix(filename),
        type: type === 'change' ? 'change' : 'rename',
      });
    }
  });
  watcher.on('error', (error) => {
    options.onError(error);
  });
  return {
    close: () => {
      watcher.close();
    },
  };
}

class FolderWatch implements TreeWatch {
  private readonly root: string;
  private readonly options: TreeWatchOptions;
  private readonly maxFolders: number;
  private readonly watchFolder: WatchFolder;
  /** Each watched folder's watch, and the inode it was started on. */
  private readonly watchers = new Map<string, { watcher: FSWatcher; ino: number }>();
  private closed = false;
  private limited = false;

  public constructor(root: string, options: TreeWatchOptions) {
    this.root = root;
    this.options = options;
    this.maxFolders = options.maxFolders ?? MAX_FOLDERS;
    this.watchFolder = options.watchFolder ?? ((path, listener) => watch(path, listener));
  }

  public close(): void {
    this.closed = true;
    for (const { watcher } of this.watchers.values()) {
      watcher.close();
    }
    this.watchers.clear();
  }

  /** Watches `relative` and the folders under it that the rules follow; `announce` reports their files as new. */
  public async add(relative: string, announce: boolean): Promise<void> {
    if (this.closed || this.watchers.has(relative)) {
      return;
    }
    if (this.watchers.size >= this.maxFolders) {
      this.limit(`only the first ${this.maxFolders} folders are watched`);
      return;
    }
    const path = join(this.root, relative);
    let watcher: FSWatcher;
    let ino: number;
    try {
      const stats = lstatSync(path);
      // Why: a folder may have become a symlink since it was seen; only the root may be reached through one.
      if (relative !== '' && !stats.isDirectory()) {
        return;
      }
      ({ ino } = stats);
      watcher = this.watchFolder(path, (type, name) => {
        this.onChange(relative, type, name);
      });
    } catch (error) {
      this.onWatchError(relative, error);
      return;
    }
    watcher.on('error', (error) => {
      this.onWatchError(relative, error);
    });
    this.watchers.set(relative, { ino, watcher });
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return;
    }
    const hasComposer = entries.some((entry) => entry.name === COMPOSER_JSON && entry.isFile());
    for (const entry of entries) {
      const child = joinRelative(relative, entry.name);
      if (entry.isDirectory()) {
        if (followsInto(relative, entry.name, hasComposer)) {
          await this.add(child, announce);
        }
      } else if (announce) {
        this.options.onEvent({ relative: child, type: 'rename' });
      }
    }
  }

  private onChange(folder: string, type: string, name: string | null): void {
    if (this.closed || name === null || name === '') {
      return;
    }
    const relative = joinRelative(folder, toPosix(name));
    const path = join(this.root, relative);
    // Why: a watched folder reports changes to itself under its own name, which would read as a child of the same name; its parent's watch reports them.
    if (name === basename(join(this.root, folder)) && !existsSync(path)) {
      if (type !== 'change') {
        this.renewed(folder);
      }
      return;
    }
    this.options.onEvent({ relative, type: type === 'change' ? 'change' : 'rename' });
    if (type === 'change') {
      return;
    }
    let stats;
    try {
      // Why lstat: a symlinked folder is never followed, as in the walk that started the watch.
      stats = lstatSync(path);
    } catch {
      this.drop(relative);
      return;
    }
    if (
      !stats.isDirectory() ||
      !followsInto(folder, name, existsSync(join(this.root, folder, COMPOSER_JSON)))
    ) {
      return;
    }
    const watched = this.watchers.get(relative);
    if (watched?.ino === stats.ino) {
      return;
    }
    // Why: a folder removed and made again before this runs (a git checkout can) leaves a watch on the removed one.
    this.drop(relative);
    // Why announce: files written into a new folder before its watch starts would go unreported.
    this.add(relative, true).catch((error: unknown) => {
      this.onWatchError(relative, error);
    });
  }

  /**
   * A watched folder was removed or moved, and its watch went with it.
   * When the path is a folder again (a git checkout removes a folder and makes it again), it is watched afresh.
   */
  private renewed(folder: string): void {
    this.drop(folder);
    if (existsSync(join(this.root, folder))) {
      this.add(folder, true).catch((error: unknown) => {
        this.onWatchError(folder, error);
      });
    }
  }

  /** Closes the watches of a folder that went away and of every folder under it. */
  private drop(relative: string): void {
    for (const [folder, { watcher }] of this.watchers) {
      if (relative === '' || folder === relative || folder.startsWith(`${relative}/`)) {
        watcher.close();
        this.watchers.delete(folder);
      }
    }
  }

  private onWatchError(relative: string, error: unknown): void {
    const code = codeOf(error);
    if (code !== undefined && OUT_OF_WATCHES.has(code)) {
      this.limit(`the system has no file watches left (${code})`);
      return;
    }
    if (relative === '') {
      this.close();
      this.options.onError(asError(error));
      return;
    }
    // A folder that went away or cannot be read: stop watching it, keep the rest.
    this.drop(relative);
  }

  private limit(message: string): void {
    if (!this.limited) {
      this.limited = true;
      this.options.onLimit(message);
    }
  }
}

function watchByFolder(root: string, options: TreeWatchOptions): TreeWatch {
  const folders = new FolderWatch(root, options);
  folders.add('', false).catch((error: unknown) => {
    folders.close();
    options.onError(asError(error));
  });
  return folders;
}

const watchTree: WatchTree = (root, options) =>
  (options.recursive ?? NATIVE_RECURSIVE_PLATFORMS.has(process.platform))
    ? watchRecursively(root, options)
    : watchByFolder(root, options);

export { watchTree, followsInto, toPosix };
export type { TreeEvent, TreeWatch, TreeWatchOptions, WatchFolder, WatchTree };
