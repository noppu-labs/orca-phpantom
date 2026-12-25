import type { PluginRequests } from 'orca';

import type { AttachStatus } from '../../protocol.ts';
import type { WorkerHost } from '../host.ts';
import { locateFile } from './locate.ts';
import {
  composerRoot,
  isLocal,
  resolveFocused,
  workspaceFor,
  type WorkspaceRow,
} from './workspaces.ts';

type OpenInput = PluginRequests['phpantom.open']['input'];

// Files attached before, tried again when a tab of theirs is shown: a new frame must locate its file anew, and the walk never reaches Composer's vendor folder, where go to definition often leads.
const REMEMBERED_FILES = 50;

/** The branch and name an editor sent, which find its workspace when the id is not in the list; both or nothing. */
function focusContext(input: OpenInput): { branch: string; displayName: string } | undefined {
  return input.branch !== null && input.displayName !== null
    ? { branch: input.branch, displayName: input.displayName }
    : undefined;
}

/** The focused workspace first, then every other local one; an empty tier is left out. */
function searchTiers(rows: WorkspaceRow[], focused: WorkspaceRow | null): string[][] {
  const others = rows.filter((row) => row !== focused && isLocal(row)).map((row) => row.path);
  return [focused ? [focused.path] : [], others].filter((tier) => tier.length > 0);
}

interface DocumentLocatorOptions {
  listWorkspaces: WorkerHost['listWorkspaces'];
  pendingPaths: () => string[];
  openPaths: () => string[];
}

type LocateResult =
  | { found: true; path: string; root: string; workspace: WorkspaceRow; approximate: boolean }
  | { found: false; status: Extract<AttachStatus, { state: 'remote' | 'single-file' }> };

class DocumentLocator {
  private readonly listWorkspaces: WorkerHost['listWorkspaces'];
  private readonly pendingPaths: () => string[];
  private readonly openPaths: () => string[];
  /** Paths attached since the worker started, oldest first; see REMEMBERED_FILES. */
  private readonly remembered = new Set<string>();

  public constructor({ listWorkspaces, pendingPaths, openPaths }: DocumentLocatorOptions) {
    this.listWorkspaces = listWorkspaces;
    this.pendingPaths = pendingPaths;
    this.openPaths = openPaths;
  }

  public async locate(input: OpenInput, text: string): Promise<LocateResult> {
    let rows = await this.listWorkspaces();
    if (input.workspaceId !== null && !rows.some((row) => row.id === input.workspaceId)) {
      // Why ask again: a worktree made in the last few seconds is missing from the cached list, and without its row the file would attach to a sibling's copy (or a remote one to a local look-alike).
      rows = await this.listWorkspaces({ fresh: true });
    }
    const context = focusContext(input);
    const focused = resolveFocused(rows, input.workspaceId, context);
    if (focused && !isLocal(focused)) {
      return { found: false, status: { host: focused.hostId ?? 'unknown', state: 'remote' } };
    }
    const tiers = searchTiers(rows, focused);
    const remembered = new Set([...this.remembered, ...this.openPaths()]);
    const located = await locateFile({
      candidates: this.pendingPaths(),
      content: text,
      known: [...remembered],
      language: input.language,
      tiers,
    });
    if (located.status === 'none') {
      return { found: false, status: { reason: 'no-file', state: 'single-file' } };
    }
    if (located.status === 'ambiguous') {
      return { found: false, status: { reason: 'ambiguous', state: 'single-file' } };
    }
    const { path } = located;
    // Why a lookup: a file found through a pending reveal comes back without its workspace.
    const workspace =
      rows.find((row) => row.path === located.root && isLocal(row)) ?? workspaceFor(path, rows);
    if (!workspace) {
      return { found: false, status: { reason: 'no-file', state: 'single-file' } };
    }
    const root = composerRoot(path, workspace.path);
    this.remember(path);
    return { approximate: located.approximate === true, found: true, path, root, workspace };
  }

  private remember(path: string): void {
    this.remembered.delete(path);
    this.remembered.add(path);
    for (const oldest of this.remembered) {
      if (this.remembered.size <= REMEMBERED_FILES) {
        break;
      }
      this.remembered.delete(oldest);
    }
  }
}

export { DocumentLocator, focusContext, searchTiers };
export type { DocumentLocatorOptions, LocateResult, OpenInput };
