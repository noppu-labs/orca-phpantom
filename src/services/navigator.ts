import { stat } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PluginRequests } from 'orca';

import type { LspRange } from '../protocol.ts';
import { messageOf } from '../utils/errors.ts';
import { isFileUri, sameUri } from '../utils/uri.ts';
import type { AttachedDocument } from './documents/attached-document.ts';
import type { EditorPosts } from './documents/editor-posts.ts';
import type { DocumentRegistry } from './documents/registry.ts';
import type { WorkerHost } from './host.ts';
import { workspaceFor, type WorkspaceRow } from './locate/workspaces.ts';
import type { PendingReveals } from './reveals.ts';

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

interface NavigatorOptions {
  registry: DocumentRegistry;
  posts: EditorPosts;
  reveals: PendingReveals;
  listWorkspaces: WorkerHost['listWorkspaces'];
  openEditor: WorkerHost['openEditor'];
  log: (message: string) => void;
}

class Navigator {
  private readonly registry: DocumentRegistry;
  private readonly posts: EditorPosts;
  private readonly reveals: PendingReveals;
  private readonly listWorkspaces: WorkerHost['listWorkspaces'];
  private readonly openEditor: WorkerHost['openEditor'];
  private readonly log: (message: string) => void;

  public constructor({
    registry,
    posts,
    reveals,
    listWorkspaces,
    openEditor,
    log,
  }: NavigatorOptions) {
    this.registry = registry;
    this.posts = posts;
    this.reveals = reveals;
    this.listWorkspaces = listWorkspaces;
    this.openEditor = openEditor;
    this.log = log;
  }

  /** Opens the file at `uri` in a tab and shows `range` in every tab that holds it; `from` is where the person was. */
  public async open(
    from: AttachedDocument,
    uri: string,
    range: LspRange
  ): Promise<PluginRequests['phpantom.navigate']['output']> {
    if (!isFileUri(uri)) {
      return { opened: false, reason: 'not-a-file' };
    }
    let path: string;
    try {
      path = fileURLToPath(uri);
    } catch {
      return { opened: false, reason: 'not-a-file' };
    }
    let row: WorkspaceRow | null = inside(from.workspace.path, path) ? from.workspace : null;
    if (!row) {
      try {
        row = workspaceFor(path, await this.listWorkspaces());
      } catch (error) {
        this.log(`navigate: could not list workspaces: ${messageOf(error)}`);
        return { opened: false, reason: 'failed' };
      }
    }
    if (!row) {
      return { opened: false, reason: 'outside-workspace' };
    }
    // Why check here: editor.open opens a missing file without complaint.
    const info = await stat(path).catch(() => null);
    if (info?.isFile() !== true) {
      return { opened: false, reason: 'failed' };
    }
    this.reveals.add(path, range);
    for (const other of this.registry.all()) {
      if (other.docId !== from.docId && sameUri(other.uri, uri)) {
        this.posts.reveal({ docId: other.docId, panel: other.panel }, range);
      }
    }
    try {
      await this.openEditor(row.id, relative(row.path, path).split(sep).join('/'));
    } catch (error) {
      this.log(`navigate: editor.open failed: ${messageOf(error)}`);
      return { opened: false, reason: 'failed' };
    }
    return { opened: true };
  }
}

export { Navigator };
export type { NavigatorOptions };
