import assert from 'node:assert/strict';
import { test } from 'node:test';

import { featureContext } from '../../../../../editor/src/modules/language/lsp/feature.ts';
import {
  afterPeek,
  languageOfUri,
  moreResultsNote,
  peekBatch,
  PeekModels,
  peekPreviews,
} from '../../../../../editor/src/modules/language/navigation/peek.ts';
import { fakeBridge, fakeContext, token } from '../../../../helpers/fake-monaco.ts';
import { withNotes } from '../../../../helpers/notes.ts';

const r = (
  startLineNumber: number,
  startColumn: number,
  endLineNumber: number,
  endColumn: number
) => ({ startLineNumber, startColumn, endLineNumber, endColumn });

function recorder(limit?: number) {
  const made: string[] = [];
  const disposed: string[] = [];
  const shown: string[] = [];
  const peek = new PeekModels((uri) => {
    made.push(uri);
    return {
      dispose: () => {
        disposed.push(uri);
      },
      show: (text) => {
        shown.push(text);
      },
    };
  }, limit);
  return { made, disposed, peek, shown };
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
  peek.ensure([file('a'), file('c')]);
  assert.deepEqual(made, ['file:///w/a.php', 'file:///w/b.php', 'file:///w/c.php']);
  assert.deepEqual(disposed, ['file:///w/b.php']);
});

test('a file read again shows its new text in the model it has', () => {
  const { made, peek, shown } = recorder();
  peek.ensure([file('a')]);
  peek.ensure([{ ...file('a'), text: 'new' }]);
  assert.deepEqual([made, shown], [['file:///w/a.php'], ['new']]);
});

test('a peek model is found whichever way its URI is spelled', () => {
  const { peek } = recorder();
  peek.ensure([{ text: '', uri: 'file:///C:/w/a(copy)/B.php' }]);
  assert.equal(peek.has('file:///c%3A/w/a%28copy%29/B.php'), true);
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

/** Previews over a stand-in Monaco that spells URIs its own way, and a disk whose files can change. */
function previews() {
  const context = fakeContext();
  const { bridge } = fakeBridge();
  const models = new Map<string, { text: string }>();
  let onCreated: (editor: unknown) => void = () => {};
  const { monaco } = context.ctx;
  const spelled = (uri: string): string =>
    uri.replaceAll(/[()@+]/gu, (character) => `%${character.codePointAt(0)?.toString(16)}`);
  Object.assign(monaco, { Uri: { parse: (uri: string) => ({ toString: () => spelled(uri) }) } });
  Object.assign(monaco.editor, {
    createModel: (text: string, _language: string, uri: { toString: () => string }) => {
      const model = {
        dispose: () => models.delete(uri.toString()),
        getValue: () => model.text,
        setValue: (value: string) => {
          model.text = value;
        },
        text,
      };
      models.set(uri.toString(), model);
      return model;
    },
    getModel: (uri: { toString: () => string }) => models.get(uri.toString()) ?? null,
    onDidCreateEditor: (listener: typeof onCreated) => {
      onCreated = listener;
      return { dispose: () => {} };
    },
  });
  const disk = { text: 'old' };
  Object.assign(bridge, {
    peek: async (uris: string[]) => ({ files: uris.map((uri) => ({ text: disk.text, uri })) }),
  });
  const { withPreviews } = peekPreviews(featureContext(context.ctx, bridge, {}));
  /** Whether an editor that shows `uri` is read-only. */
  const readOnly = (uri: string): unknown => {
    let changed = (): void => {};
    let given: { readOnly?: boolean } = {};
    onCreated({
      getModel: () => ({ uri: monaco.Uri.parse(uri) }),
      onDidChangeModel: (listener: typeof changed) => {
        changed = listener;
      },
      updateOptions: (options: typeof given) => {
        given = options;
      },
    });
    changed();
    return given.readOnly;
  };
  return {
    disk,
    peek: async (uris: string[]) =>
      withPreviews(
        uris.map((uri) => ({ range: r(1, 1, 1, 1), uri })),
        token,
        false
      ),
    readOnly,
    text: (uri: string) => models.get(spelled(uri))?.text,
  };
}

// Why: nothing saves what is typed into a preview.
test('a preview is read-only whatever its path holds', async () => {
  const { peek, readOnly } = previews();
  for (const uri of [
    B,
    'file:///w/a(copy)/B.php',
    'file:///w/@acme/B.php',
    'file:///w/a+b/B.php',
  ]) {
    await peek([uri]);
    assert.equal(readOnly(uri), true, uri);
  }
  assert.equal(readOnly(C), false);
});

test('a second peek at a file that changed shows its new text', async () => {
  const { disk, peek, text } = previews();
  await peek([B]);
  disk.text = 'new';
  await peek([B]);
  assert.equal(text(B), 'new');
});

test('every place a peek lists has its preview, the second time too', async () => {
  const { peek, text } = previews();
  const files = Array.from({ length: 40 }, (_, index) => `file:///w/F${index}.php`);
  const notes = await withNotes(async () => {
    for (const time of ['first', 'second']) {
      const shown = await peek(files);
      assert.equal(shown.length, 25, time);
      assert.deepEqual(
        shown.filter(({ uri }) => text(uri) === undefined),
        [],
        time
      );
    }
  });
  assert.deepEqual(notes, ['15 more results are in files not shown here.']);
});
