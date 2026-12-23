import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  afterPeek,
  languageOfUri,
  moreResultsNote,
  peekBatch,
  PeekModels,
} from '../../../../../editor/src/modules/language/navigation/peek.ts';

const r = (
  startLineNumber: number,
  startColumn: number,
  endLineNumber: number,
  endColumn: number
) => ({ startLineNumber, startColumn, endLineNumber, endColumn });

function recorder(limit?: number) {
  const made: string[] = [];
  const disposed: string[] = [];
  const peek = new PeekModels((uri) => {
    made.push(uri);
    return {
      dispose: () => {
        disposed.push(uri);
      },
    };
  }, limit);
  return { made, disposed, peek };
}

const file = (name: string) => ({ uri: `file:///w/${name}.php`, text: `<?php // ${name}` });

test('peek models are capped and least recently used go first', () => {
  const { disposed, peek } = recorder(2);
  peek.ensure([file('a'), file('b'), file('c')]);
  assert.deepEqual(disposed, ['file:///w/a.php']);
  assert.equal(peek.has('file:///w/a.php'), false);
  assert.equal(peek.has('file:///w/b.php'), true);
  assert.equal(peek.has('file:///w/c.php'), true);
});

test('a peek model an answer uses again is kept over older ones', () => {
  const { made, disposed, peek } = recorder(2);
  peek.ensure([file('a'), file('b')]);
  peek.touch(['file:///w/a.php']);
  peek.ensure([file('a'), file('c')]);
  assert.deepEqual(made, ['file:///w/a.php', 'file:///w/b.php', 'file:///w/c.php']);
  assert.deepEqual(disposed, ['file:///w/b.php']);
});

test('disposing drops every peek model', () => {
  const { disposed, peek } = recorder();
  peek.ensure([file('a'), file('b')]);
  peek.dispose();
  disposed.sort();
  assert.deepEqual(disposed, ['file:///w/a.php', 'file:///w/b.php']);
  assert.equal(peek.has('file:///w/a.php'), false);
});

const B = 'file:///w/B.php';

const C = 'file:///w/C.php';

const inB = { uri: B, range: r(1, 1, 1, 1) };

const inC = { uri: C, range: r(2, 1, 2, 1) };

const own = { uri: 'inmemory://phpantom/d1.php', range: r(3, 1, 3, 1) };

test('references leave out locations in files peek did not read', () => {
  assert.deepEqual(afterPeek([own, inB, inC, inC], [B, C], [B], false), {
    shown: [own, inB],
    left: 2,
  });
});

test('a definition keeps its location without a preview, so going to it still works', () => {
  assert.deepEqual(afterPeek([inC], [C], [], true), { shown: [inC], left: 0 });
});

test('the note for files not shown counts in the singular and the plural', () => {
  assert.equal(moreResultsNote(1), '1 more result is in a file not shown here.');
  assert.equal(moreResultsNote(3), '3 more results are in files not shown here.');
});

test('a peek asks for at most 25 files; locations in the rest are left out with the note count', () => {
  const wanted = Array.from({ length: 30 }, (_, i) => `file:///w/F${i}.php`);
  const asked = peekBatch(wanted);
  assert.deepEqual(asked, wanted.slice(0, 25));
  const locations = wanted.map((uri) => ({ uri, range: r(1, 1, 1, 1) }));
  // The worker read every file it was asked for; the five never asked for count as left out.
  const { shown, left } = afterPeek(locations, wanted, asked, false);
  assert.equal(shown.length, 25);
  assert.equal(left, 5);
});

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
