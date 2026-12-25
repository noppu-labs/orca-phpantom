import type { PluginRequests } from 'orca';

import type { AttachedDocument } from '../services/documents/attached-document.ts';
import type { DocumentRegistry } from '../services/documents/registry.ts';
import { fitsAnswer } from '../services/fit-answer.ts';
import { gitBaseline } from '../services/git-baseline.ts';
import { gitBlame } from '../services/git-blame.ts';
import type { GitLocator } from '../services/git-locator.ts';

type Input<Name extends keyof PluginRequests> = PluginRequests[Name]['input'];
type Output<Name extends keyof PluginRequests> = PluginRequests[Name]['output'];

interface GitControllerOptions {
  registry: DocumentRegistry;
  gitLocator: GitLocator;
}

class GitController {
  private readonly registry: DocumentRegistry;
  private readonly gitLocator: GitLocator;

  public constructor({ registry, gitLocator }: GitControllerOptions) {
    this.registry = registry;
    this.gitLocator = gitLocator;
  }

  public async gitBaseline(
    input: Input<'phpantom.gitBaseline'>
  ): Promise<Output<'phpantom.gitBaseline'>> {
    const doc = this.registry.attached(input.docId, input.session);
    if (!doc) return { detached: true };
    const git = await this.gitLocator.path();
    return git === null ? null : gitBaseline(git, doc.path, input.previous);
  }

  public async gitBlame(input: Input<'phpantom.gitBlame'>): Promise<Output<'phpantom.gitBlame'>> {
    // A copy that failed its length check is not the editor's text: detached keeps the rows and asks in full next time.
    const current = (): AttachedDocument | null => {
      const doc = this.registry.attached(input.docId, input.session);
      return doc && !doc.needsResync ? doc : null;
    };
    if (!current()) return { detached: true };
    const git = await this.gitLocator.path();
    // The first lookup runs Git, so the document is checked again after it.
    const doc = current();
    if (!doc) return { detached: true };
    if (git === null) return null;
    const { mirror, path } = doc;
    const answer = await gitBlame(git, path, mirror.text, mirror.revision, input.previous);
    // Orca refuses an answer over its limit, and author names have no bound on length or number.
    return answer === null || fitsAnswer(answer) ? answer : null;
  }
}

export { GitController };
export type { GitControllerOptions };
