import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { assert, test } from 'orca/testing';

import { openWhole, setup } from '../../helpers/worker.ts';

test('peek reads files in order and counts the rest', async () => {
  const files: Record<string, string> = { 'a/A.php': '<?php // ok\n' };
  for (let i = 0; i < 30; i++) {
    files[`a/p/F${i}.php`] = `<?php // ${i}\n`;
  }
  const { worker, docs } = await setup({ files });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const uris = Array.from({ length: 30 }, (_, i) => pathToFileURL(docs[`a/p/F${i}.php`]).href);
  const peek = await worker.request('phpantom.peek', {
    docId: 'd1',
    session: status.session,
    uris,
  });
  assert.equal(peek.files.length, 25);
  assert.equal(peek.omitted, 5);
  assert.deepEqual(peek.files[3], { uri: uris[3], text: '<?php // 3\n' });
});

test('peek reads only regular files, and passes over one that does not fit', async () => {
  const { worker, docs } = await setup({
    files: {
      'a/A.php': '<?php // ok\n',
      'a/B.php': '<?php // b\n',
      'a/Big.php': 'x'.repeat(700 * 1024),
      // Fits as a file, and not in the answer, where each quote takes two bytes.
      'a/Quotes.php': '"'.repeat(400 * 1024),
    },
  });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const folder = dirname(docs['a/A.php']);
  const uris = [pathToFileURL(folder).href];
  // Why a FIFO: reading one waits for a writer forever, so an unchecked read would hang this request.
  if (process.platform !== 'win32') {
    execFileSync('mkfifo', [join(folder, 'pipe.php')]);
    uris.push(pathToFileURL(join(folder, 'pipe.php')).href);
  }
  uris.push(
    pathToFileURL(docs['a/Big.php']).href,
    pathToFileURL(docs['a/Quotes.php']).href,
    pathToFileURL(docs['a/B.php']).href
  );
  const peek = await worker.request('phpantom.peek', {
    docId: 'd1',
    session: status.session,
    uris,
  });
  assert.deepEqual(peek.files, [
    { uri: pathToFileURL(docs['a/B.php']).href, text: '<?php // b\n' },
  ]);
  assert.equal(peek.omitted, uris.length - 1);
});
