import type { WorkspaceRow } from './locate/workspaces.ts';
import type { StatusBarUpdate } from './status.ts';

interface WorkerHost {
  /** May answer from a short cache; `fresh` asks Orca again. */
  listWorkspaces: (options?: { fresh?: boolean }) => Promise<WorkspaceRow[]>;
  /** `path` is relative to the workspace, with forward slashes: `editor.open` refuses absolute paths. */
  openEditor: (workspaceId: string, path: string) => Promise<void>;
  post: (event: string, payload: unknown, options: { panel: string }) => void;
  status: (update: StatusBarUpdate) => void;
  log: (message: string) => void;
  settings: () => Promise<{ phpantomPath: string; allowDownload: boolean }>;
}

export type { WorkerHost };
