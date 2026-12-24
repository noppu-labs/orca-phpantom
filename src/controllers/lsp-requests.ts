import type { RequestInput, RequestOutput } from '../protocol.ts';
import type { DocumentRegistry } from '../services/documents/registry.ts';

interface LspRequestsControllerOptions {
  registry: DocumentRegistry;
}

class LspRequestsController {
  private readonly registry: DocumentRegistry;

  public constructor({ registry }: LspRequestsControllerOptions) {
    this.registry = registry;
  }

  public async request(
    input: RequestInput<'phpantom.request'>,
    signal: AbortSignal
  ): Promise<RequestOutput<'phpantom.request'>> {
    const doc = this.registry.attached(input.docId, input.session);
    return doc ? doc.request(input.method, input.params, signal) : { detached: true };
  }
}

export { LspRequestsController };
export type { LspRequestsControllerOptions };
