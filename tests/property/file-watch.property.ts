import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  FILE_CHANGED,
  FILE_CREATED,
  FILE_DELETED,
  classify,
  kindsOf,
  placeOf,
} from '../../src/services/lsp/file-watch.ts';
import { takeUnder } from '../../src/services/lsp/known-files.ts';
import { fc } from './setup.ts';

const kinds = fc.record({ change: fc.boolean(), create: fc.boolean(), delete: fc.boolean() });

test('classify reports only a change the watchers asked for, and gives up only when none fits', async () => {
  await fc.assert(
    fc.property(fc.boolean(), fc.boolean(), kinds, (renamed, exists, accepted) => {
      const type = classify(renamed, exists, accepted);
      if (type === null) {
        assert.ok(exists ? !accepted.create && !accepted.change : !accepted.delete);
      } else {
        const asked = {
          [FILE_CREATED]: accepted.create,
          [FILE_CHANGED]: accepted.change,
          [FILE_DELETED]: accepted.delete,
        };
        assert.ok(asked[type]);
        assert.equal(type === FILE_DELETED, !exists);
      }
    })
  );
});

test('kindsOf reads every WatchKind number as its three bits', async () => {
  await fc.assert(
    fc.property(fc.nat({ max: 7 }), (kind) => {
      const { create, change, delete: deleted } = kindsOf(kind);
      assert.equal(Number(create) + 2 * Number(change) + 4 * Number(deleted), kind);
    })
  );
});

const segment = fc.oneof(
  fc.stringMatching(/^[\w-]{1,10}(?:\.php)?$/u),
  fc.constantFrom('vendor', 'composer', 'node_modules', '.git', 'storage', 'src', '.hidden')
);

test('placeOf never lets an event through from inside a hidden folder or node_modules', async () => {
  await fc.assert(
    fc.property(
      fc.array(segment, { minLength: 1, maxLength: 6 }),
      fc.boolean(),
      (segments, rootHasComposer) => {
        const relative = segments.join('/');
        const place = placeOf(relative, (folder) => folder === '' && rootHasComposer);
        const folders = segments.slice(0, -1);
        if (place === 'composer') {
          assert.ok(rootHasComposer && relative.startsWith('vendor/composer/'));
        } else if (folders.some((name) => name === 'node_modules' || name.startsWith('.'))) {
          assert.equal(place, 'skip');
        }
      }
    )
  );
});

const path = fc.array(fc.constantFrom('src', 'Y', 'Y2', 'A.php', 'B'), {
  minLength: 1,
  maxLength: 4,
});

test('takeUnder takes exactly the known paths with one of the folders above them', async () => {
  await fc.assert(
    fc.property(fc.array(path), fc.array(path), (knownPaths, folderPaths) => {
      const known = new Set(knownPaths.map((segments) => segments.join('/')));
      const folders = new Set(folderPaths.map((segments) => segments.join('/')));
      const before = [...known];
      const taken = new Set(takeUnder(known, folders));
      for (const entry of before) {
        const inside = [...folders].some((folder) => entry.startsWith(`${folder}/`));
        assert.equal(taken.has(entry), inside, entry);
        assert.equal(known.has(entry), !inside, entry);
      }
    })
  );
});
