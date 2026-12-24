import type { PluginRequests } from 'orca';

import type { DocumentRegistry } from '../services/documents/registry.ts';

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
    return doc ? doc.request(input.method, input.params, signal) : { detached: true };
  }
}

export { LspRequestsController };
export type { LspRequestsControllerOptions };
