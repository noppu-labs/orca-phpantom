import type { PluginRequests } from 'orca';

import type { DocumentGit } from '../services/document-git.ts';

type Input<Name extends keyof PluginRequests> = PluginRequests[Name]['input'];
type Output<Name extends keyof PluginRequests> = PluginRequests[Name]['output'];

class GitController {
  private readonly documentGit: DocumentGit;

  public constructor({ documentGit }: { documentGit: DocumentGit }) {
    this.documentGit = documentGit;
  }

  public async gitBaseline(
    input: Input<'phpantom.gitBaseline'>
  ): Promise<Output<'phpantom.gitBaseline'>> {
    return this.documentGit.baseline(input);
  }

  public async gitBlame(input: Input<'phpantom.gitBlame'>): Promise<Output<'phpantom.gitBlame'>> {
    return this.documentGit.blame(input);
  }
}

export { GitController };
