import { stat } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PluginRequests } from 'orca';

import type { EditorPosts } from '../services/documents/editor-posts.ts';
import type { DocumentRegistry } from '../services/documents/registry.ts';
import type { WorkerHost } from '../services/host.ts';
import { workspaceFor, type WorkspaceRow } from '../services/locate/workspaces.ts';
import { readPeekFiles } from '../services/peek-files.ts';
import type { PendingReveals } from '../services/reveals.ts';
import { messageOf } from '../utils/errors.ts';
import { isFileUri, sameUri } from '../utils/uri.ts';

type Input<Name extends keyof PluginRequests> = PluginRequests[Name]['input'];
type Output<Name extends keyof PluginRequests> = PluginRequests[Name]['output'];

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

interface NavigationControllerOptions {
  registry: DocumentRegistry;
  posts: EditorPosts;
  reveals: PendingReveals;
  listWorkspaces: WorkerHost['listWorkspaces'];
  openEditor: WorkerHost['openEditor'];
  log: (message: string) => void;
}

class NavigationController {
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
  }: NavigationControllerOptions) {
    this.registry = registry;
    this.posts = posts;
    this.reveals = reveals;
    this.listWorkspaces = listWorkspaces;
    this.openEditor = openEditor;
    this.log = log;
  }

  public async navigate(input: Input<'phpantom.navigate'>): Promise<Output<'phpantom.navigate'>> {
    const doc = this.registry.attached(input.docId, input.session);
    if (!doc) {
      return { opened: false, reason: 'failed' };
    }
    if (!isFileUri(input.uri)) {
      return { opened: false, reason: 'not-a-file' };
    }
    let path: string;
    try {
      path = fileURLToPath(input.uri);
    } catch {
      return { opened: false, reason: 'not-a-file' };
    }
    let row: WorkspaceRow | null = inside(doc.workspace.path, path) ? doc.workspace : null;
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
    this.reveals.add(path, input.range);
    for (const other of this.registry.all()) {
      if (other.docId !== doc.docId && sameUri(other.uri, input.uri)) {
        this.posts.reveal({ docId: other.docId, panel: other.panel }, input.range);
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

  public async peek(input: Input<'phpantom.peek'>): Promise<Output<'phpantom.peek'>> {
    if (!this.registry.attached(input.docId, input.session)) {
      return { files: [], omitted: input.uris.length };
    }
    return readPeekFiles(input.uris);
  }
}

export { NavigationController };
export type { NavigationControllerOptions };
