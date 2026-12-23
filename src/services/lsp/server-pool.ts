import type { ServerState } from '../status.ts';
import type { OpenFiles } from './open-files.ts';
import type { PhpantomServer, RefreshKind } from './server.ts';

interface PoolEntry {
  root: string;
  server: PhpantomServer | null;
  starting: Promise<PhpantomServer> | null;
  state: ServerState;
  docs: Set<string>;
  files: OpenFiles;
  /** When this root was restarted after a crash, for the 3-in-5-minutes budget. */
  restarts: number[];
  crashed: boolean;
  idle: ReturnType<typeof setTimeout> | null;
}

interface ServerEventSink {
  diagnostics: (entry: PoolEntry, uri: string, list: unknown[]) => void;
  exited: (entry: PoolEntry, message: string) => void;
  refresh: (entry: PoolEntry, kind: RefreshKind) => void;
}

export type { PoolEntry, ServerEventSink };
