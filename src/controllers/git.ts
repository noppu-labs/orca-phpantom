import type { RequestInput, RequestOutput } from '../protocol.ts';
import type { DocumentGit } from '../services/document-git.ts';

class GitController {
  private readonly documentGit: DocumentGit;

  public constructor({ documentGit }: { documentGit: DocumentGit }) {
    this.documentGit = documentGit;
  }

  public async gitBaseline(
    input: RequestInput<'phpantom.gitBaseline'>
  ): Promise<RequestOutput<'phpantom.gitBaseline'>> {
    return this.documentGit.baseline(input);
  }

  public async gitBlame(
    input: RequestInput<'phpantom.gitBlame'>
  ): Promise<RequestOutput<'phpantom.gitBlame'>> {
    return this.documentGit.blame(input);
  }
}

export { GitController };
