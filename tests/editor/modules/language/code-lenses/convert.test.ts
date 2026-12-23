// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  codeLensWanted,
  lensTargets,
  parseCodeLens,
  parseCodeLenses,
} from '../../../../../editor/src/modules/language/code-lenses/convert.ts';
import { fromLspRange } from '../../../../../editor/src/modules/language/lsp/positions.ts';

const U = 'file:///w/app/A.php';

const at = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to },
});

// Why: PHPantom 1.1.0 puts a "0 references" lens on a line of a Blade template's HTML.
test('code lenses are asked for in PHP only, and only when the server offers them', () => {
  assert.equal(codeLensWanted('php', { codeLensProvider: { resolveProvider: true } }), true);
  assert.equal(codeLensWanted('blade', { codeLensProvider: { resolveProvider: true } }), false);
  assert.equal(codeLensWanted('twig', { codeLensProvider: { resolveProvider: true } }), false);
  assert.equal(codeLensWanted('php', {}), false);
});

const show = (...args: unknown[]) => ({
  title: 'a lens',
  command: 'editor.action.showReferences',
  arguments: args,
});

const elsewhere = (file: string, line: number) => ({
  uri: `file:///w/app/${file}.php`,
  range: at(line, 4, 9),
});

test('a lens that counts places in this document leads to them from its own position', () => {
  assert.deepEqual(
    lensTargets(show(U, { line: 17, character: 20 }, [elsewhere('B', 3), elsewhere('C', 8)]), U),
    {
      anchor: { lineNumber: 18, column: 21 },
      locations: [
        { uri: 'file:///w/app/B.php', range: fromLspRange(at(3, 4, 9)) },
        { uri: 'file:///w/app/C.php', range: fromLspRange(at(8, 4, 9)) },
      ],
    }
  );
});

// PHPantom names the target as the command's document for a lens with one target (a test, a factory, a route).
test('a lens whose command starts in another file leads to that file, with no anchor of its own', () => {
  const target = elsewhere('InvitationFactory', 0);
  assert.deepEqual(lensTargets(show(target.uri, { line: 0, character: 0 }, [target]), U), {
    anchor: null,
    locations: [{ uri: target.uri, range: fromLspRange(target.range) }],
  });
  assert.deepEqual(lensTargets(show(target.uri, { line: 2, character: 6 }, []), U), {
    anchor: null,
    locations: [{ uri: target.uri, range: fromLspRange(at(2, 6, 6)) }],
  });
});

test('a lens with nowhere to go is text: no places, a placeholder, another command, or arguments that are not places', () => {
  assert.equal(lensTargets(show(U, { line: 1, character: 0 }, []), U), null);
  assert.equal(lensTargets({ title: '- references', command: '' }, U), null);
  assert.equal(
    lensTargets({ title: 'Run', command: 'phpantom.navigateToPrototype', arguments: [U, {}] }, U),
    null
  );
  assert.equal(lensTargets(show(), U), null);
  assert.equal(lensTargets(show(7, { line: 1, character: 0 }, []), U), null);
  assert.equal(lensTargets(show(U, { line: '1' }, [elsewhere('B', 3)]), U), null);
  assert.equal(lensTargets(show(U, { line: 1, character: 0 }, 'B'), U), null);
  assert.equal(lensTargets(show(U, { line: 1, character: 0 }, [7]), U), null);
  // Not even the place that can be read: the lens's title counts them all.
  assert.equal(lensTargets(show(U, { line: 1, character: 0 }, [elsewhere('B', 3), 7]), U), null);
});

test('one malformed lens is left out and the rest stay, each as sent; an answer that is no list has none', () => {
  const first = { range: at(3, 0, 0), data: { kind: 'phpReferences' } };
  const last = { range: at(5, 0, 0), command: { title: 't', command: '', arguments: null } };
  for (const broken of [
    null,
    7,
    { command: { title: 't', command: '' } },
    { range: at(-1, 0, 0) },
    { range: at(4, 0, 0), command: 'x' },
    { range: at(4, 0, 0), command: { title: 't' } },
    { range: at(4, 0, 0), command: { command: 'x' } },
    { range: at(4, 0, 0), command: { title: 't', command: 'x', arguments: {} } },
  ]) {
    const kept = parseCodeLenses([first, broken, last]);
    assert.equal(kept?.length, 2, JSON.stringify(broken));
    assert.equal(kept?.[0], first);
    assert.equal(kept?.[1], last);
    assert.equal(parseCodeLens(broken), null, JSON.stringify(broken));
  }
  assert.equal(parseCodeLens({ ...first, command: null })?.command, null);
  assert.deepEqual(parseCodeLenses([]), []);
  assert.equal(parseCodeLenses(null), null);
  assert.equal(parseCodeLenses({ lenses: [] }), null);
});
