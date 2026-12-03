// Tells PHPantom about files that change on disk. After it starts, PHPantom registers file watchers (`client/registerCapability` for `workspace/didChangeWatchedFiles`); this watches the Composer root and sends it the changes that match them.
//
// Composer needs one more step. PHPantom rescans vendor when composer.json or composer.lock changes, but Composer writes those two before it fills vendor, and `composer install` and `dump-autoload` leave them alone.
// So once vendor/composer has been quiet for a moment, composer.json is reported changed as well, and the rescan reads the finished vendor.
import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';

import { isRecord } from '../../utils/json.ts';
import { walksInto } from '../locate/locate.ts';
import {
  watchTree as nativeWatchTree,
  type TreeEvent,
  type TreeWatch,
  type WatchTree,
} from './tree-watch.ts';

/** LSP's WatchKind bits, and the kind a watcher that names none asks for. */
const WATCH_CREATE = 1;
const WATCH_CHANGE = 2;
const WATCH_DELETE = 4;
const WATCH_ALL = 7;
const BIT_BASE = 2;

/** LSP's FileChangeType. */
const FILE_CREATED = 1;
const FILE_CHANGED = 2;
const FILE_DELETED = 3;

type FileChangeType = typeof FILE_CREATED | typeof FILE_CHANGED | typeof FILE_DELETED;

const COMPOSER_JSON = 'composer.json';
const COMPOSER_VENDOR_PREFIX = 'vendor/composer/';
// Why these waits: a save or a checkout arrives as a burst of events; one notification covers the burst, and a long one is still sent every 2 s.
const QUIET_MS = 200;
const MAX_WAIT_MS = 2000;
// Why 1 s: Composer writes vendor/composer's files within a few milliseconds of each other once it is done.
const COMPOSER_QUIET_MS = 1000;
const MAX_CHANGES_PER_NOTIFICATION = 1000;

/** Which changes a watcher, or the watchers matching one path, ask to hear about. */
interface WatchKinds {
  create: boolean;
  change: boolean;
  delete: boolean;
}

interface FileWatcher {
  glob: string;
  kinds: WatchKinds;
}

const NO_KINDS: WatchKinds = { change: false, create: false, delete: false };

/** Whether `bit` (a power of two) is set in `value`, without bitwise operators. */
const hasBit = (value: number, bit: number): boolean => Math.floor(value / bit) % BIT_BASE === 1;

/** The kinds a WatchKind number asks for; anything but a non-negative integer asks for all. */
function kindsOf(kind: unknown): WatchKinds {
  const value = typeof kind === 'number' && Number.isInteger(kind) && kind >= 0 ? kind : WATCH_ALL;
  return {
    change: hasBit(value, WATCH_CHANGE),
    create: hasBit(value, WATCH_CREATE),
    delete: hasBit(value, WATCH_DELETE),
  };
}

interface FileEvent {
  uri: string;
  type: FileChangeType;
}

interface FileWatchOptions {
  root: string;
  send: (changes: FileEvent[]) => void;
  log: (message: string) => void;
  watchTree?: WatchTree;
  quietMs?: number;
  maxWaitMs?: number;
  composerQuietMs?: number;
}

/** The watchers of one registration: glob strings only, since the client does not offer relative patterns. */
function parseWatchers(registerOptions: unknown): FileWatcher[] {
  if (!isRecord(registerOptions) || !Array.isArray(registerOptions.watchers)) {
    return [];
  }
  const watchers: FileWatcher[] = [];
  for (const watcher of registerOptions.watchers) {
    if (
      isRecord(watcher) &&
      typeof watcher.globPattern === 'string' &&
      watcher.globPattern !== ''
    ) {
      watchers.push({ glob: watcher.globPattern, kinds: kindsOf(watcher.kind) });
    }
  }
  return watchers;
}

/** What the watchers whose glob matches the path ask for, together; nothing when none matches. */
function acceptedKinds(relative: string, watchers: Iterable<FileWatcher>): WatchKinds {
  const kinds = { ...NO_KINDS };
  for (const watcher of watchers) {
    if (posix.matchesGlob(relative, watcher.glob)) {
      kinds.create ||= watcher.kinds.create;
      kinds.change ||= watcher.kinds.change;
      kinds.delete ||= watcher.kinds.delete;
    }
  }
  return kinds;
}

const asksForAny = (kinds: WatchKinds): boolean => kinds.create || kinds.change || kinds.delete;

/**
 * The change to report for a path, or null when the watchers want neither reading of it.
 * Many tools save by writing a new file and renaming it over the old, so a `rename` of a path that
 * still exists may be a change: it is reported as created when that is asked for, else as changed.
 */
function classify(renamed: boolean, exists: boolean, accepted: WatchKinds): FileChangeType | null {
  if (!exists) {
    return accepted.delete ? FILE_DELETED : null;
  }
  if (renamed && accepted.create) {
    return FILE_CREATED;
  }
  if (accepted.change) {
    return FILE_CHANGED;
  }
  return accepted.create ? FILE_CREATED : null;
}

/**
 * Where an event belongs: `composer` for Composer's own files in the root's vendor/composer, `skip` for
 * anything inside a folder the file locator does not walk (hidden ones, node_modules, vendor beside a
 * composer.json), `file` otherwise.
 */
function placeOf(
  relative: string,
  hasComposer: (folder: string) => boolean
): 'composer' | 'file' | 'skip' {
  if (relative.startsWith(COMPOSER_VENDOR_PREFIX) && hasComposer('')) {
    return 'composer';
  }
  const segments = relative.split('/');
  for (let index = 0; index < segments.length - 1; index++) {
    const parent = segments.slice(0, index).join('/');
    if (!walksInto(segments[index] ?? '', hasComposer(parent))) {
      return 'skip';
    }
  }
  return 'file';
}

class FileWatch {
  private readonly options: FileWatchOptions;
  private readonly registrations = new Map<string, FileWatcher[]>();
  /** Paths waiting to be reported, and whether any of their events was a `rename`. */
  private readonly pending = new Map<string, boolean>();
  private readonly composerFolders = new Map<string, boolean>();
  private tree: TreeWatch | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private composerTimer: ReturnType<typeof setTimeout> | undefined;
  private firstPendingAt = 0;
  private closed = false;

  public constructor(options: FileWatchOptions) {
    this.options = options;
  }

  public get watching(): boolean {
    return this.tree !== null;
  }

  public register(id: string, watchers: FileWatcher[]): void {
    if (this.closed) {
      return;
    }
    this.registrations.set(id, watchers);
    if (this.tree === null && this.watchers().length > 0) {
      this.start();
    }
  }

  public unregister(id: string): void {
    this.registrations.delete(id);
    if (this.watchers().length === 0) {
      this.stopTree();
    }
  }

  public close(): void {
    this.closed = true;
    this.registrations.clear();
    this.stopTree();
  }

  private watchers(): FileWatcher[] {
    return [...this.registrations.values()].flat();
  }

  private start(): void {
    const { root, log } = this.options;
    const watchTree = this.options.watchTree ?? nativeWatchTree;
    try {
      this.tree = watchTree(root, {
        onError: (error) => {
          log(`PHPantom stopped hearing about file changes in ${root}: ${error.message}`);
          this.stopTree();
        },
        onEvent: (event) => {
          this.guard(() => {
            this.onEvent(event);
          });
        },
        onLimit: (message) => {
          log(`PHPantom hears about file changes in only part of ${root}: ${message}`);
        },
      });
    } catch (error) {
      log(
        `PHPantom will not hear about file changes in ${root}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private stopTree(): void {
    this.tree?.close();
    this.tree = null;
    clearTimeout(this.flushTimer);
    clearTimeout(this.composerTimer);
    this.flushTimer = undefined;
    this.composerTimer = undefined;
    this.pending.clear();
    this.firstPendingAt = 0;
  }

  private hasComposer(folder: string): boolean {
    let known = this.composerFolders.get(folder);
    if (known === undefined) {
      known = existsSync(join(this.options.root, folder, COMPOSER_JSON));
      this.composerFolders.set(folder, known);
    }
    return known;
  }

  /** Runs a watch or timer callback; a throw there would end the worker, so it is logged instead. */
  private guard(callback: () => void): void {
    try {
      callback();
    } catch (error) {
      this.options.log(
        `PHPantom file watch failed in ${this.options.root}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private onEvent(event: TreeEvent): void {
    if (this.tree === null || event.relative === '') {
      return;
    }
    const place = placeOf(event.relative, (folder) => this.hasComposer(folder));
    if (place === 'composer') {
      clearTimeout(this.composerTimer);
      this.composerTimer = setTimeout(() => {
        this.guard(() => {
          this.composerSettled();
        });
      }, this.options.composerQuietMs ?? COMPOSER_QUIET_MS);
      this.composerTimer.unref();
      return;
    }
    if (place === 'skip' || !asksForAny(acceptedKinds(event.relative, this.watchers()))) {
      return;
    }
    this.pending.set(
      event.relative,
      (this.pending.get(event.relative) ?? false) || event.type === 'rename'
    );
    const now = Date.now();
    if (this.firstPendingAt === 0) {
      this.firstPendingAt = now;
    }
    const quiet = this.options.quietMs ?? QUIET_MS;
    const deadline = this.firstPendingAt + (this.options.maxWaitMs ?? MAX_WAIT_MS);
    clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(
      () => {
        this.guard(() => {
          this.flush();
        });
      },
      Math.max(0, Math.min(quiet, deadline - now))
    );
    this.flushTimer.unref();
  }

  private flush(): void {
    this.flushTimer = undefined;
    this.firstPendingAt = 0;
    // Why forget: a composer.json may have been added or removed since the last burst.
    this.composerFolders.clear();
    const watchers = this.watchers();
    const changes: FileEvent[] = [];
    for (const [relative, renamed] of this.pending) {
      const path = join(this.options.root, relative);
      const type = classify(renamed, existsSync(path), acceptedKinds(relative, watchers));
      if (type !== null) {
        changes.push({ type, uri: pathToFileURL(path).href });
      }
    }
    this.pending.clear();
    this.send(changes);
  }

  private composerSettled(): void {
    this.composerTimer = undefined;
    if (this.pending.size > 0) {
      clearTimeout(this.flushTimer);
      this.flush();
    }
    const path = join(this.options.root, COMPOSER_JSON);
    if (existsSync(path) && acceptedKinds(COMPOSER_JSON, this.watchers()).change) {
      this.send([{ type: FILE_CHANGED, uri: pathToFileURL(path).href }]);
    }
  }

  private send(changes: FileEvent[]): void {
    for (let start = 0; start < changes.length; start += MAX_CHANGES_PER_NOTIFICATION) {
      this.options.send(changes.slice(start, start + MAX_CHANGES_PER_NOTIFICATION));
    }
  }
}

export {
  FileWatch,
  parseWatchers,
  acceptedKinds,
  kindsOf,
  classify,
  placeOf,
  FILE_CREATED,
  FILE_CHANGED,
  FILE_DELETED,
};
export type { FileChangeType, FileEvent, FileWatcher, FileWatchOptions, WatchKinds };
