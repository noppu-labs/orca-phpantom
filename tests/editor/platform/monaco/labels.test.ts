import { assert, test } from 'orca/testing';

import { ModelLabels, type LabelUri } from '../../../../editor/src/platform/monaco/labels.ts';

/** A URI with the members labels read; `fsPath` as Monaco gives it on macOS and Linux. */
function uri(scheme: string, authority: string, path: string): LabelUri {
  return {
    fsPath: path,
    path,
    scheme,
    toString: () => `${scheme}://${authority}${path}`,
  };
}

const model = uri('inmemory', 'phpantom', '/0b6f3c1e-7d4a-4f0e-9a51-2c8d7e6f5a43.php');
const modelFolder = uri('inmemory', 'phpantom', '/');
const file = uri('file', '', '/srv/shop/app/Models/Product.php');
const fileFolder = uri('file', '', '/srv/shop/app/Models');
const other = uri('file', '', '/srv/shop/app/Http/Controllers/ProductController.php');

test('the model is labelled as its file, and its folder as the file folder', () => {
  const labels = new ModelLabels();
  labels.showAs([
    [model, file],
    [modelFolder, fileFolder],
  ]);
  assert.equal(labels.getUriBasenameLabel(model), 'Product.php');
  assert.equal(labels.getUriLabel(model), '/srv/shop/app/Models/Product.php');
  assert.equal(labels.getUriLabel(modelFolder), '/srv/shop/app/Models');
  assert.equal(labels.getUriBasenameLabel(other), 'ProductController.php');
  assert.equal(labels.getUriLabel(other), '/srv/shop/app/Http/Controllers/ProductController.php');
});

test('other URIs, and the model once forgotten, are labelled as Monaco labels them', () => {
  const labels = new ModelLabels();
  labels.showAs([[model, file]]);
  labels.showAs([]);
  assert.equal(labels.getUriBasenameLabel(model), '0b6f3c1e-7d4a-4f0e-9a51-2c8d7e6f5a43.php');
  // Not a file: Monaco shows the path, not a file system path.
  assert.equal(labels.getUriLabel(modelFolder), '/');
});
