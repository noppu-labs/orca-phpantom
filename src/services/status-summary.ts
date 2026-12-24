import type { BinaryProvider } from './binary/provider.ts';
import { SOURCE_WORDS } from './binary/resolve.ts';
import type { DocumentRegistry } from './documents/registry.ts';
import type { ServerPool } from './lsp/server-pool.ts';

interface StatusSummaryOptions {
  binaryProvider: BinaryProvider;
  registry: DocumentRegistry;
  serverPool: ServerPool;
}

/** What the status command says: the binary, then each server with its documents. */
class StatusSummary {
  private readonly binaryProvider: BinaryProvider;
  private readonly registry: DocumentRegistry;
  private readonly serverPool: ServerPool;

  public constructor({ binaryProvider, registry, serverPool }: StatusSummaryOptions) {
    this.binaryProvider = binaryProvider;
    this.registry = registry;
    this.serverPool = serverPool;
  }

  public text(): string {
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
}

export { StatusSummary };
export type { StatusSummaryOptions };
