import { messageOf } from '../utils/errors.ts';
import type { ResolvedSource } from './binary/resolve.ts';
import { aggregate, renderStatus, type ServerState, type StatusBarUpdate } from './status.ts';

interface StatusSnapshot {
  servers: ServerState[];
  downloading: boolean;
  error: string | null;
  resolved: { version: string; source: ResolvedSource } | null;
}

interface StatusReporterOptions {
  snapshot: () => StatusSnapshot;
  send: (update: StatusBarUpdate) => void;
  log: (message: string) => void;
}

const STATUS_INTERVAL_MS = 1000;

class StatusReporter {
  private readonly snapshot: () => StatusSnapshot;
  private readonly send: (update: StatusBarUpdate) => void;
  private readonly log: (message: string) => void;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStatusAt = 0;
  private lastStatus = '';
  private disposed = false;

  public constructor({ snapshot, send, log }: StatusReporterOptions) {
    this.snapshot = snapshot;
    this.send = send;
    this.log = log;
  }

  /** At most once a second; a change inside the second is sent when it ends, so the last state arrives. */
  public update(): void {
    if (this.disposed || this.statusTimer) {
      return;
    }
    const wait = this.lastStatusAt + STATUS_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      this.emit();
      return;
    }
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.emit();
    }, wait);
    this.statusTimer.unref?.();
  }

  public dispose(): void {
    this.disposed = true;
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
  }

  private emit(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.snapshot();
    const states: ServerState[] = [...snapshot.servers];
    if (snapshot.downloading) {
      states.push({ phase: 'downloading' });
    }
    if (snapshot.error !== null && snapshot.error !== '') {
      states.push({ message: snapshot.error, phase: 'error' });
    }
    const state = aggregate(states);
    if (state.phase === 'ready' && snapshot.resolved !== null) {
      state.version = snapshot.resolved.version;
      state.source = snapshot.resolved.source;
    }
    const update = renderStatus(state);
    const key = JSON.stringify(update);
    if (key === this.lastStatus) {
      return;
    }
    this.lastStatusAt = Date.now();
    this.lastStatus = key;
    try {
      this.send(update);
    } catch (error) {
      this.log(`status bar update failed: ${messageOf(error)}`);
    }
  }
}

export { StatusReporter };
export type { StatusReporterOptions, StatusSnapshot };
