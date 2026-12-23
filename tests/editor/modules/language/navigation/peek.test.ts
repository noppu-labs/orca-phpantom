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

const asWritten = (uri: string): string => uri;

function recorder(limit?: number, keyOf = asWritten) {
  const made: string[] = [];
  const disposed: string[] = [];
  const shown: string[] = [];
  const create = (uri: string) => {
    made.push(uri);
    return {
      dispose: () => {
        disposed.push(uri);
      },
      show: (text: string) => {
        shown.push(text);
      },
    };
  };
  const peek = new PeekModels(create, keyOf, limit);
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

test('two URIs with one key share a peek model', () => {
  const { made, peek } = recorder(undefined, (uri) => uri.replaceAll('%3A', ':'));
  peek.ensure([{ text: '', uri: 'file:///c:/w/B.php' }]);
  assert.equal(peek.has('file:///c%3A/w/B.php'), true);
  peek.ensure([{ text: '', uri: 'file:///c%3A/w/B.php' }]);
  assert.equal(made.length, 1);
});

// Why: nothing would dispose it, and the previews of the next attach would not know it for one of theirs.
test('no peek model is made after disposing', () => {
  const { made, peek } = recorder();
  peek.dispose();
  peek.ensure([file('a')]);
  assert.deepEqual(made, []);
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
  const models = new Map<string, { sets: number; text: string }>();
  let onCreated: (editor: unknown) => void = () => {};
  const { monaco } = context.ctx;
  const spelled = (uri: string): string =>
    uri.replaceAll(/[()@+]/gu, (character) => `%${character.codePointAt(0)?.toString(16)}`);
  Object.assign(monaco, { Uri: { parse: (uri: string) => ({ toString: () => spelled(uri) }) } });
  Object.assign(monaco.editor, {
    createModel: (text: string, _language: string, uri: { toString: () => string }) => {
      assert.ok(!models.has(uri.toString()), 'Monaco throws on a second model for one URI');
      const model = {
        dispose: () => models.delete(uri.toString()),
        // As Monaco does: a byte order mark is not part of the text.
        getValue: () => model.text.replace(/^\u{FEFF}/u, ''),
        sets: 0,
        setValue: (value: string) => {
          model.sets += 1;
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
  const asked: string[] = [];
  const read = (uris: string[]): unknown => ({
    files: uris.map((uri) => ({ text: disk.text, uri })),
  });
  const worker = { answer: read };
  Object.assign(bridge, {
    peek: async (uris: string[]) => {
      asked.push(...uris);
      return worker.answer(uris);
    },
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
    asked,
    ctx: context.ctx,
    disk,
    peek: async (uris: string[]) =>
      withPreviews(
        uris.map((uri) => ({ range: r(1, 1, 1, 1), uri })),
        token,
        false
      ),
    readOnly,
    read,
    sets: (uri: string) => models.get(spelled(uri))?.sets,
    text: (uri: string) => models.get(spelled(uri))?.text,
    worker,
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

// `uriKey` takes these for one file. Monaco does not, and shows a place only when its own URI has a model.
test('two spellings Monaco tells apart each have a preview', async () => {
  const { peek, readOnly, text } = previews();
  const spellings = ['file:///C:/w/app/B.php', 'file:///C:/w/App/B.php'];
  await peek(spellings);
  for (const uri of spellings) {
    assert.equal(text(uri), 'old', uri);
    assert.equal(readOnly(uri), true, uri);
  }
});

// Why: setting it again would clear the highlights of a list that is open on it.
test('a preview whose file did not change is left alone', async () => {
  const { disk, peek, sets } = previews();
  disk.text = '\u{FEFF}<?php';
  await peek([B]);
  await peek([B]);
  assert.equal(sets(B), 0);
});

test('a file Monaco has a model for already is not asked for, and is no preview', async () => {
  const { asked, ctx, peek, readOnly, text } = previews();
  ctx.monaco.editor.createModel('typed', 'php', ctx.monaco.Uri.parse(C));
  const shown = await peek([B, C]);
  assert.deepEqual(asked, [B]);
  assert.deepEqual(
    shown.map(({ uri }) => uri),
    [B, C]
  );
  assert.equal(readOnly(C), false);
  assert.equal(text(C), 'typed');
});

test('a model made while the files were read keeps its text', async () => {
  const { ctx, peek, read, text, worker } = previews();
  worker.answer = (uris) => {
    ctx.monaco.editor.createModel('typed', 'php', ctx.monaco.Uri.parse(B));
    return read(uris);
  };
  await peek([B]);
  assert.equal(text(B), 'typed');
});

test('no answer keeps every place, so going to one still works', async () => {
  const { peek, worker } = previews();
  worker.answer = () => null;
  assert.equal((await peek([B, C])).length, 2);
});

test('an editor inside a read-only one is read-only whatever it shows', () => {
  const { ctx, readOnly } = previews();
  Object.assign(ctx.editor, { getOption: () => true });
  assert.equal(readOnly(C), true);
});
