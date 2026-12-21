import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assert, test } from 'orca/testing';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string): string => readFileSync(root + path, 'utf8');

test('the toolkit page is a version 2 manifest', () => {
  assert.ok(read('docs/toolkit-page.yaml').includes('schemaVersion: 2'));
});

// Why: the page tells readers to verify the release tarball by name, so every release must update it.
test('the toolkit page names the tarball of the version in package.json', () => {
  const { version } = JSON.parse(read('package.json')) as { version: string };
  assert.ok(
    read('docs/toolkit-page.yaml').includes(
      `gh attestation verify orca-phpantom-${version}.tar.gz --repo noppu-labs/orca-phpantom`
    )
  );
});
