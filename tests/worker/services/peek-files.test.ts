import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { readPeekFiles } from '../../../src/services/peek-files.ts';

test('a URI that is no file is passed over and counted', async () => {
  assert.deepEqual(await readPeekFiles(['https://example.com/x.php']), { files: [], omitted: 1 });
});

test('a file URI that names no path here is passed over, and the others are read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'phpantom-peek-'));
  try {
    const path = join(dir, 'A.php');
    writeFileSync(path, '<?php // a\n');
    const uri = pathToFileURL(path).href;
    // An encoded slash is refused on every system; a host only outside Windows.
    assert.deepEqual(await readPeekFiles(['file:///a%2Fb.php', uri]), {
      files: [{ text: '<?php // a\n', uri }],
      omitted: 1,
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
