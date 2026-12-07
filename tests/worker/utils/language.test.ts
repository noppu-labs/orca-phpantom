import { assert, test } from 'orca/testing';

import { languageOfName, pageLanguage } from '../../../src/utils/language.ts';

test('a file name tells its language, in any case', () => {
  assert.equal(languageOfName('index.html.twig'), 'twig');
  assert.equal(languageOfName('page.HTML.TWIG'), 'twig');
  assert.equal(languageOfName('_card.twig'), 'twig');
  assert.equal(languageOfName('home.blade.php'), 'blade');
  assert.equal(languageOfName('Home.BLADE.PHP'), 'blade');
  assert.equal(languageOfName('User.php'), 'php');
  assert.equal(languageOfName('acme.module'), 'php');
});

test('a name that only looks like one has no language', () => {
  for (const name of [
    '.twig',
    'twig',
    'page.twig.bak',
    'page.html',
    'page.htm',
    '.php',
    'routes.yaml',
    '',
  ]) {
    assert.equal(languageOfName(name), null, name);
  }
});

test('a page runs the language it names, and PHP when it names none', () => {
  assert.equal(pageLanguage('twig'), 'twig');
  assert.equal(pageLanguage('blade'), 'blade');
  assert.equal(pageLanguage('php'), 'php');
  assert.equal(pageLanguage(undefined), 'php');
  assert.equal(pageLanguage('html'), 'php');
});
