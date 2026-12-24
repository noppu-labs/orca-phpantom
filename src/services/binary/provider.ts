import { homedir } from 'node:os';

import { MS_PER_MINUTE } from '../../constants/units.ts';
import { messageOf } from '../../utils/errors.ts';
import type { WorkerHost } from '../host.ts';
import { SOURCE_WORDS, type Resolution, type resolveBinary } from './resolve.ts';

// A failed lookup or download is kept this long, so tabs retrying (on show, after typing) do not download in a loop.
const FAILED_BINARY_MS = 2 * MS_PER_MINUTE;

interface BinaryProviderOptions {
  resolve: typeof resolveBinary;
  settings: WorkerHost['settings'];
  log: (message: string) => void;
  now: () => number;
  onChange: () => void;
}

interface BinarySnapshot {
  downloading: boolean;
  error: string | null;
  resolved: Extract<Resolution, { ok: true }> | null;
}

class BinaryProvider {
  private readonly resolve: typeof resolveBinary;
  private readonly settings: WorkerHost['settings'];
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private readonly onChange: () => void;
  private resolution: Promise<Resolution> | null = null;
  /** When `resolution` failed; it is looked up again FAILED_BINARY_MS later. */
  private failedAt: number | null = null;
  private resolved: Extract<Resolution, { ok: true }> | null = null;
  private downloading = false;
  private resolveError: string | null = null;

  public constructor({ resolve, settings, log, now, onChange }: BinaryProviderOptions) {
    this.resolve = resolve;
    this.settings = settings;
    this.log = log;
    this.now = now;
    this.onChange = onChange;
  }

  public async get(): Promise<Resolution> {
    if (
      this.resolution &&
      this.failedAt !== null &&
      this.now() - this.failedAt >= FAILED_BINARY_MS
    ) {
      // Why look again at all: a download may work now, or the binary may have been installed meanwhile.
      this.resolution = null;
      this.failedAt = null;
    }
    if (!this.resolution) {
      const pending = this.findBinary();
      this.resolution = pending;
      void pending.then((resolution) => {
        if (this.resolution !== pending) {
          return;
        }
        if (resolution.ok) {
          this.resolved = resolution;
          this.log(
            `Using PHPantom ${resolution.version} (${SOURCE_WORDS[resolution.source]}): ${resolution.path}`
          );
        } else {
          this.failedAt = this.now();
          this.log(`PHPantom is not available: ${resolution.message}`);
        }
      });
    }
    const lookup = this.resolution;
    const resolution = await lookup;
    // Why check: a settings change or a restart may have dropped this lookup, and its error is not about the one in use.
    if (this.resolution === lookup) {
      this.resolveError = resolution.ok ? null : resolution.message;
    }
    return resolution;
  }

  /** After a settings change or a restart: find the binary again before the next server starts. */
  public forget(): void {
    this.resolution = null;
    this.failedAt = null;
    this.resolved = null;
    // Why clear the error: it described the old settings; the next open finds out about the new ones.
    if (this.resolveError !== null && this.resolveError !== '') {
      this.resolveError = null;
      this.onChange();
    }
  }

  public snapshot(): BinarySnapshot {
    return {
      downloading: this.downloading,
      error: this.resolveError !== null && this.resolveError !== '' ? this.resolveError : null,
      resolved: this.resolved,
    };
  }

  private async findBinary(): Promise<Resolution> {
    try {
      const settings = await this.settings();
      return await this.resolve({
        allowDownload: settings.allowDownload,
        arch: process.arch,
        env: process.env,
        home: homedir(),
        log: (message) => {
          this.log(message);
        },
        onDownload: () => {
          this.downloading = true;
          this.onChange();
        },
        platform: process.platform,
        settingPath: settings.phpantomPath,
      });
    } catch (error) {
      return { message: messageOf(error), ok: false };
    } finally {
      if (this.downloading) {
        this.downloading = false;
        this.onChange();
      }
    }
  }
}

export { BinaryProvider, type BinaryProviderOptions, type BinarySnapshot };
