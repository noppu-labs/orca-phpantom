import type { PluginRequests } from 'orca';

import type { DocumentRegistry } from '../services/documents/registry.ts';
import type { Navigator } from '../services/navigator.ts';
import { readPeekFiles } from '../services/peek-files.ts';

type Input<Name extends keyof PluginRequests> = PluginRequests[Name]['input'];
type Output<Name extends keyof PluginRequests> = PluginRequests[Name]['output'];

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

  public async navigate(input: Input<'phpantom.navigate'>): Promise<Output<'phpantom.navigate'>> {
    const doc = this.registry.attached(input.docId, input.session);
    return doc
      ? this.navigator.open(doc, input.uri, input.range)
      : { opened: false, reason: 'failed' };
  }

  public async peek(input: Input<'phpantom.peek'>): Promise<Output<'phpantom.peek'>> {
    return this.registry.attached(input.docId, input.session)
      ? readPeekFiles(input.uris)
      : { files: [], omitted: input.uris.length };
  }
}

export { NavigationController };
export type { NavigationControllerOptions };
