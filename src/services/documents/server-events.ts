import { sameUri } from '../../utils/uri.ts';
import type { PoolEntry, ServerEventSink } from '../lsp/server-pool.ts';
import type { RefreshKind } from '../lsp/server.ts';
import type { EditorPosts } from './editor-posts.ts';
import type { DocumentRegistry } from './registry.ts';

function serverEvents(registry: DocumentRegistry, posts: EditorPosts): ServerEventSink {
  return {
    diagnostics(entry: PoolEntry, uri: string, list: unknown[]) {
      const file = entry.files.find(uri);
      if (file) {
        file.diagnostics = list;
      }
      for (const docId of entry.docs) {
        const doc = registry.get(docId);
        if (doc && doc.server === entry.server && sameUri(doc.uri, uri)) {
          doc.diagnostics = list.length;
          posts.diagnostics({ docId, panel: doc.panel }, list);
        }
      }
    },
    exited(entry: PoolEntry, message: string) {
      for (const docId of entry.docs) {
        const doc = registry.get(docId);
        if (doc) {
          registry.forget(docId);
          posts.status({ docId, panel: doc.panel }, { message, state: 'error' });
        }
      }
    },
    refresh(entry: PoolEntry, kind: RefreshKind) {
      const panels = new Set<string>();
      for (const docId of entry.docs) {
        const doc = registry.get(docId);
        if (doc) {
          panels.add(doc.panel);
        }
      }
      for (const panel of panels) {
        posts.refresh(panel, kind);
      }
    },
  };
}

export { serverEvents };
