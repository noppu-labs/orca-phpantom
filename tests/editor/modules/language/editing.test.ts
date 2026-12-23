import assert from 'node:assert/strict';
import { test } from 'node:test';

import { languageOfUri } from '../../../../editor/src/modules/language/navigation/peek.ts';

test('a peeked file is previewed in its own language, and as plain text when it has none here', () => {
  assert.equal(languageOfUri('file:///w/resources/views/home.blade.php'), 'blade');
  assert.equal(languageOfUri('file:///w/resources/views/Home.BLADE.PHP'), 'blade');
  assert.equal(languageOfUri('file:///w/app/Blade.php'), 'php');
  assert.equal(languageOfUri('file:///w/web/modules/acme/acme.module'), 'php');
  assert.equal(languageOfUri('file:///w/templates/base.html.twig'), 'twig');
  assert.equal(languageOfUri('file:///w/templates/My%20Page.html.twig'), 'twig');
  assert.equal(languageOfUri('file:///w/config/routes.yaml'), 'plaintext');
  assert.equal(languageOfUri('file:///w/config/doctrine/User.orm.xml'), 'plaintext');
  assert.equal(languageOfUri('file:///w/app/home.blade.php.bak'), 'plaintext');
});
