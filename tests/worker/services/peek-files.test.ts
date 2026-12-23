import { assert, test } from 'orca/testing';

import { readPeekFiles } from '../../../src/services/peek-files.ts';

test('a URI that is no file is passed over and counted', async () => {
  assert.deepEqual(await readPeekFiles(['https://example.com/x.php']), { files: [], omitted: 1 });
});
