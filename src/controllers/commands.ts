import type { BinaryProvider } from '../services/binary/provider.ts';
import { SOURCE_WORDS } from '../services/binary/resolve.ts';
import type { DocumentRegistry } from '../services/documents/registry.ts';
import type { Lifecycle } from '../services/lifecycle.ts';
import type { ServerPool } from '../services/lsp/server-pool.ts';

interface CommandsControllerOptions {
  binaryProvider: BinaryProvider;
  lifecycle: Lifecycle;
  registry: DocumentRegistry;
  serverPool: ServerPool;
}

class CommandsController {
  private readonly binaryProvider: BinaryProvider;
  private readonly lifecycle: Lifecycle;
  private readonly registry: DocumentRegistry;
  private readonly serverPool: ServerPool;

  public constructor({
    binaryProvider,
    lifecycle,
    registry,
    serverPool,
  }: CommandsControllerOptions) {
    this.binaryProvider = binaryProvider;
    this.lifecycle = lifecycle;
    this.registry = registry;
    this.serverPool = serverPool;
  }

  public status(): string {
    const lines: string[] = [];
    const { resolved, error } = this.binaryProvider.snapshot();
    if (resolved !== null) {
      lines.push(
        `PHPantom ${resolved.version} (${SOURCE_WORDS[resolved.source]}): ${resolved.path}`
      );
    }
    if (error !== null) {
      lines.push(`PHPantom error: ${error}`);
    }
    for (const entry of this.serverPool.entries()) {
      const { phase, percent, message } = entry.state;
      const detail = `${phase}${percent === undefined ? '' : ` ${percent}%`}${message === undefined || message === '' ? '' : ` (${message})`}`;
      lines.push(`${entry.root}: ${detail}, ${entry.docs.size} open document(s)`);
      for (const docId of entry.docs) {
        const doc = this.registry.get(docId);
        if (doc) {
          lines.push(`  ${doc.path}: ${doc.diagnostics} diagnostic(s)`);
        }
      }
    }
    return lines.length === 0 ? 'PHPantom: no PHP files open.' : lines.join('\n');
  }

  public async restart(): Promise<string> {
    const running = await this.lifecycle.restart();
    return running === 0
      ? 'PHPantom: nothing was running; servers start again as PHP files open.'
      : `PHPantom: stopped ${running} server(s); open editors start them again.`;
  }
}

export { CommandsController };
export type { CommandsControllerOptions };
