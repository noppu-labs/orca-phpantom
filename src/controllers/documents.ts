import type { AttachStatus, RequestInput, RequestOutput } from '../protocol.ts';
import type { Attachments } from '../services/documents/attachments.ts';
import type { DocumentRegistry } from '../services/documents/registry.ts';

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
    input: RequestInput<'phpantom.open'>,
    caller: { panel: string }
  ): Promise<AttachStatus> {
    return this.attachments.open(input, caller.panel);
  }

  // oxlint-disable-next-line typescript/require-await -- a phpantom.* handler like the rest: async keeps its answer a promise and a throw from the mirror a rejection, which main.ts and the tests await
  public async change(
    input: RequestInput<'phpantom.change'>
  ): Promise<RequestOutput<'phpantom.change'>> {
    const doc = this.registry.attached(input.docId, input.session);
    if (!doc) {
      return { detached: true };
    }
    return doc.change(input);
  }

  public async close(
    input: RequestInput<'phpantom.close'>
  ): Promise<RequestOutput<'phpantom.close'>> {
    return this.attachments.close(input.docId);
  }

  // oxlint-disable-next-line typescript/require-await -- a phpantom.* handler like the rest: async keeps its answer a promise, which main.ts and the tests await
  public async ping(input: RequestInput<'phpantom.ping'>): Promise<RequestOutput<'phpantom.ping'>> {
    return this.registry.attached(input.docId, input.session) ? { ok: true } : { detached: true };
  }
}

export { DocumentsController };
export type { DocumentsControllerOptions };
