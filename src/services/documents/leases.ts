import { MS_PER_SECOND } from '../../constants/units.ts';
import { messageOf } from '../../utils/errors.ts';
import type { AttachedDocument } from './attached-document.ts';
import type { Attachments } from './attachments.ts';
import type { DocumentLanes } from './lanes.ts';
import type { DocumentRegistry } from './registry.ts';

interface LeasesOptions {
  registry: DocumentRegistry;
  attachments: Attachments;
  lanes: DocumentLanes;
  log: (message: string) => void;
  now: () => number;
  leaseMs: number;
  sweepMs: number;
}

class Leases {
  private readonly registry: DocumentRegistry;
  private readonly attachments: Attachments;
  private readonly lanes: DocumentLanes;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private readonly leaseMs: number;
  private readonly sweepMs: number;
  private readonly sweepTimer: ReturnType<typeof setInterval>;
  private lastSweepAt: number;
  private disposed = false;

  public constructor({ registry, attachments, lanes, log, now, leaseMs, sweepMs }: LeasesOptions) {
    this.registry = registry;
    this.attachments = attachments;
    this.lanes = lanes;
    this.log = log;
    this.now = now;
    this.leaseMs = leaseMs;
    this.sweepMs = sweepMs;
    this.lastSweepAt = this.now();
    this.sweepTimer = setInterval(() => {
      void this.sweep();
    }, this.sweepMs);
    this.sweepTimer.unref?.();
  }

  /** Releases documents whose editor went quiet, as `close` would. The timer calls it; resolves once they are released. */
  public async sweep(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const now = this.now();
    const gap = now - this.lastSweepAt;
    this.lastSweepAt = now;
    if (gap > 2 * this.sweepMs) {
      // The computer slept or the worker was held up: editors could not ping meanwhile either, so silence says nothing yet.
      // The next tick, on time, judges after they have had the chance.
      this.log(
        `Lease check ran ${Math.round((gap - this.sweepMs) / MS_PER_SECOND)} s late; releasing nothing this time`
      );
      return;
    }
    const expired = (doc: AttachedDocument | undefined): doc is AttachedDocument =>
      doc !== undefined && this.now() - doc.lastSeen > this.leaseMs;
    const releases: Promise<void>[] = [];
    for (const doc of this.registry.all()) {
      if (!expired(doc)) {
        continue;
      }
      const { docId } = doc;
      // Why in its lane and checked again there: an open in flight for this docId finishes first, and a document it attached anew has just been seen.
      releases.push(
        this.lanes
          .run(
            docId,
            // oxlint-disable-next-line typescript/require-await -- the lane chains the task with then(); a promise-returning task keeps the lane settling as late as it does now
            async () => {
              const current = this.registry.get(docId);
              if (this.disposed || current !== doc || !expired(current)) {
                return;
              }
              this.log(
                `Released ${current.path}: its editor was not heard from for ${Math.round(this.leaseMs / MS_PER_SECOND)} s (${this.registry.all().length - 1} document(s) still open)`
              );
              this.attachments.expire(current);
            }
          )
          .catch((error: unknown) => {
            this.log(`releasing ${docId} failed: ${messageOf(error)}`);
          })
      );
    }
    await Promise.all(releases);
  }

  public dispose(): void {
    this.disposed = true;
    clearInterval(this.sweepTimer);
  }
}

export { Leases };
export type { LeasesOptions };
