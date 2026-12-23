import type { ServerState } from '../status.ts';
import type { OpenFiles } from './open-files.ts';
import type { PhpantomServer } from './server.ts';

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

export type { PoolEntry };
