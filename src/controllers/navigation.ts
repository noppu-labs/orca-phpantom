import type { RequestInput, RequestOutput } from '../protocol.ts';
import type { DocumentRegistry } from '../services/documents/registry.ts';
import type { Navigator } from '../services/navigator.ts';
import { readPeekFiles } from '../services/peek-files.ts';

interface NavigationControllerOptions {
  registry: DocumentRegistry;
  navigator: Navigator;
}

class NavigationController {
  private readonly registry: DocumentRegistry;
  private readonly navigator: Navigator;

  public constructor({ registry, navigator }: NavigationControllerOptions) {
    this.registry = registry;
    this.navigator = navigator;
  }

  public async navigate(
    input: RequestInput<'phpantom.navigate'>
  ): Promise<RequestOutput<'phpantom.navigate'>> {
    const doc = this.registry.attached(input.docId, input.session);
    return doc
      ? this.navigator.open(doc, input.uri, input.range)
      : { opened: false, reason: 'failed' };
  }

  public async peek(input: RequestInput<'phpantom.peek'>): Promise<RequestOutput<'phpantom.peek'>> {
    return this.registry.attached(input.docId, input.session)
      ? readPeekFiles(input.uris)
      : { files: [], omitted: input.uris.length };
  }
}

export { NavigationController };
export type { NavigationControllerOptions };
