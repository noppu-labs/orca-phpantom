// Lists the files under a folder of the project, so that a folder moved in or out can be reported one file at a time.
// PHPantom acts on a change to a file and ignores one to a folder, and a file watch reports a moved folder only by its own path.

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { COMPOSER_JSON, walksInto } from '../locate/locate.ts';

// Why 10,000: as for the folder watch, more than a Drupal site without vendor and node_modules has.
const MAX_FOLDERS = 10_000;

interface Listing {
  /** Paths relative to the root, with `/` between segments. */
  files: string[];
  /** False when the folder limit cut the listing short. */
  complete: boolean;
}

interface ListOptions {
  maxFolders?: number;
  /** Checked after each folder is read; once true the listing stops and returns what it has. */
  stopped?: () => boolean;
}

/**
 * The files under `relative` (`''` for the root), in the folders the file locator walks.
 * A symlink is listed as a file and never followed, so every path lies under the root.
 */
async function listFiles(
  root: string,
  relative: string,
  options: ListOptions = {}
): Promise<Listing> {
  const maxFolders = options.maxFolders ?? MAX_FOLDERS;
  const files: string[] = [];
  const queue = [relative];
  let read = 0;
  for (let folder = queue.shift(); folder !== undefined; folder = queue.shift()) {
    if (read >= maxFolders) {
      return { complete: false, files };
    }
    read += 1;
    let entries;
    try {
      entries = await readdir(join(root, folder), { withFileTypes: true });
    } catch {
      continue;
    }
    if (options.stopped?.() === true) {
      return { complete: false, files };
    }
    const hasComposer = entries.some((entry) => entry.name === COMPOSER_JSON && entry.isFile());
    for (const entry of entries) {
      const child = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (walksInto(entry.name, hasComposer)) {
          queue.push(child);
        }
      } else {
        files.push(child);
      }
    }
  }
  return { complete: true, files };
}

/** Removes from `known` and returns the paths that lie inside one of `folders`. */
function takeUnder(known: Set<string>, folders: ReadonlySet<string>): string[] {
  const taken: string[] = [];
  if (folders.size === 0) {
    return taken;
  }
  for (const path of known) {
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
      if (folders.has(path.slice(0, slash))) {
        taken.push(path);
        break;
      }
    }
  }
  for (const path of taken) {
    known.delete(path);
  }
  return taken;
}

export { listFiles, takeUnder };
export type { Listing, ListOptions };
