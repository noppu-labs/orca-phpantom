import { assert, test } from 'orca/testing';

import type { AttachedDocument } from '../../../../src/services/documents/attached-document.ts';
import type { Attachments } from '../../../../src/services/documents/attachments.ts';
import { DocumentLanes } from '../../../../src/services/documents/lanes.ts';
import { Leases } from '../../../../src/services/documents/leases.ts';
import type { DocumentRegistry } from '../../../../src/services/documents/registry.ts';

test('after dispose, a sweep releases nothing', async () => {
  const doc = { docId: 'd1', lastSeen: 0 } as unknown as AttachedDocument;
  const registry = {
    all: () => [doc],
    get: (docId: string) => (docId === 'd1' ? doc : undefined),
  } as unknown as DocumentRegistry;
  const released: string[] = [];
  const attachments = {
    expire: (expiredDoc: AttachedDocument) => {
      released.push(expiredDoc.docId);
    },
  } as unknown as Attachments;
  const leases = new Leases({
    attachments,
    lanes: new DocumentLanes(),
    leaseMs: 150,
    log: () => undefined,
    now: () => 1000,
    registry,
    sweepMs: 1e9,
  });
  leases.dispose();
  await leases.sweep();
  assert.deepEqual(released, []);
});
