import type { PluginRequests } from 'orca';

import type { DocumentRegistry } from '../services/documents/registry.ts';
import { fitAnswer } from '../services/fit-answer.ts';
import { sendFull } from '../services/lsp/open-files.ts';
import { messageOf } from '../utils/errors.ts';

type Input<Name extends keyof PluginRequests> = PluginRequests[Name]['input'];
type Output<Name extends keyof PluginRequests> = PluginRequests[Name]['output'];

interface LspRequestsControllerOptions {
  registry: DocumentRegistry;
}

class LspRequestsController {
  private readonly registry: DocumentRegistry;

  public constructor({ registry }: LspRequestsControllerOptions) {
    this.registry = registry;
  }

  public async request(
    input: Input<'phpantom.request'>,
    signal: AbortSignal
  ): Promise<Output<'phpantom.request'>> {
    const doc = this.registry.attached(input.docId, input.session);
    if (!doc) {
      return { detached: true };
    }
    if (doc.needsResync) {
      // Its copy failed the length check: an answer now would be about text the editor does not have.
      return { error: 'the document is being sent again' };
    }
    // Why: several documents can hold one file, and PHPantom holds whichever sent last.
    // Positions in the question, and edits in the answer, are this document's.
    sendFull(doc.server, doc.file, doc.mirror.text);
    const params = input.method.startsWith('textDocument/')
      ? { ...input.params, textDocument: { uri: doc.uri } }
      : input.params;
    let result: unknown;
    try {
      result = (await doc.server.request(input.method, params, signal)) ?? null;
    } catch (error) {
      // Why: a request that failed because its server died is a detach, not an answer from PHPantom.
      return doc.server.alive ? { error: messageOf(error) } : { detached: true };
    }
    return fitAnswer(input.method, result);
  }
}

export { LspRequestsController };
export type { LspRequestsControllerOptions };
