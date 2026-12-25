import type { PluginRequests } from 'orca';

import type { AttachStatus } from '../protocol.ts';
import type { Attachments } from '../services/documents/attachments.ts';
import type { DocumentRegistry } from '../services/documents/registry.ts';

type Input<Name extends keyof PluginRequests> = PluginRequests[Name]['input'];
type Output<Name extends keyof PluginRequests> = PluginRequests[Name]['output'];

interface DocumentsControllerOptions {
  attachments: Attachments;
  registry: DocumentRegistry;
}

class DocumentsController {
  private readonly attachments: Attachments;
  private readonly registry: DocumentRegistry;

  public constructor({ attachments, registry }: DocumentsControllerOptions) {
    this.attachments = attachments;
    this.registry = registry;
  }

  public async open(
    input: Input<'phpantom.open'>,
    caller: { panel: string }
  ): Promise<AttachStatus> {
    return this.attachments.open(input, caller.panel);
  }

  // oxlint-disable-next-line typescript/require-await -- a phpantom.* handler like the rest: async keeps its answer a promise and a throw from the mirror a rejection, which main.ts and the tests await
  public async change(input: Input<'phpantom.change'>): Promise<Output<'phpantom.change'>> {
    const doc = this.registry.attached(input.docId, input.session);
    if (!doc) {
      return { detached: true };
    }
    return doc.change(input);
  }

  // oxlint-disable-next-line typescript/require-await -- a phpantom.* handler like the rest: async keeps its answer a promise, which main.ts and the tests await
  public async close(input: Input<'phpantom.close'>): Promise<Output<'phpantom.close'>> {
    return this.attachments.close(input.docId);
  }

  // oxlint-disable-next-line typescript/require-await -- a phpantom.* handler like the rest: async keeps its answer a promise, which main.ts and the tests await
  public async ping(input: Input<'phpantom.ping'>): Promise<Output<'phpantom.ping'>> {
    return this.registry.attached(input.docId, input.session) ? { ok: true } : { detached: true };
  }
}

export { DocumentsController };
export type { DocumentsControllerOptions };
