import { homedir } from 'node:os';

import { findGit, gitCandidates } from './git-executable.ts';

interface GitLocatorOptions {
  find?: () => Promise<string | null>;
  log: (message: string) => void;
}

class GitLocator {
  private readonly find: () => Promise<string | null>;
  private readonly log: (message: string) => void;
  /** The Git lookup, kept until forgotten; its `null` is logged once per lookup. */
  private git: Promise<string | null> | null = null;

  public constructor({ find, log }: GitLocatorOptions) {
    this.find =
      find ?? (async () => findGit(gitCandidates(process.env, process.platform, homedir())));
    this.log = log;
  }

  // Memoised, so the lookup and its one log line are shared by every Git request.
  public async path(): Promise<string | null> {
    this.git ??= Promise.resolve()
      .then(async () => this.find())
      .catch(() => null)
      .then((found) => {
        if (found === null) {
          this.log(
            'Git not found in PATH or the usual folders; the Git gutter and author rows stay empty.'
          );
        }
        return found;
      });
    return this.git;
  }

  public forget(): void {
    this.git = null;
  }
}

export { GitLocator };
export type { GitLocatorOptions };
