import assert from 'node:assert/strict';
import { test } from 'node:test';

import { installOpener } from '../../../../../editor/src/modules/language/navigation/opener.ts';
import { fakeBridge, fakeContext } from '../../../../helpers/fake-monaco.ts';
import { withNotes } from '../../../../helpers/notes.ts';

/** The opener installed over a bridge that gives `answer`, and what it was asked to open. */
function setup(answer: unknown) {
  const context = fakeContext();
  const { bridge } = fakeBridge();
  const opened: { range: unknown; uri: string }[] = [];
  Object.assign(bridge, {
    navigate: async (uri: string, range: unknown) => {
      opened.push({ range, uri });
      return answer;
    },
  });
  let opener: any;
  Object.assign(context.ctx.monaco.editor, {
    registerEditorOpener: (registered: unknown) => {
      opener = registered;
      return { dispose: () => {} };
    },
  });
  installOpener(context.ctx, bridge);
  const open = async (uri: string, at?: object): Promise<boolean> =>
    opener.openCodeEditor(null, { toString: () => uri }, at);
  return { model: context.model, open, opened };
}

const OTHER = 'file:///w/B.php';

test('a place in this file is left to Monaco, which moves the cursor', async () => {
  const { model, open, opened } = setup({ opened: true });
  assert.equal(await open(model.uri.toString()), false);
  assert.deepEqual(opened, []);
});

test('another file opens in a tab at the selection, at the position, or at the top', async () => {
  const { open, opened } = setup({ opened: true });
  const selection = { endColumn: 9, endLineNumber: 3, startColumn: 5, startLineNumber: 3 };
  for (const at of [selection, { column: 5, lineNumber: 3 }, undefined]) {
    assert.equal(await open(OTHER, at), true);
  }
  const at = (line: number, from: number, to: number) => ({
    range: { end: { character: to, line }, start: { character: from, line } },
    uri: OTHER,
  });
  assert.deepEqual(opened, [at(2, 4, 8), at(2, 4, 4), at(0, 0, 0)]);
});

test('no answer leaves the file to Monaco, and a refusal says why', async () => {
  assert.equal(await setup(null).open(OTHER), false);
  const notes = await withNotes(async () => {
    assert.equal(await setup({ opened: false, reason: 'outside-workspace' }).open(OTHER), true);
  });
  assert.deepEqual(notes, ['That definition is outside your open workspaces.']);
});
