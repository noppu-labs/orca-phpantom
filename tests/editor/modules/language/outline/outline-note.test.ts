import { assert, test } from 'orca/testing';

import {
  outlineCutNotifier,
  outlineCutText,
} from '../../../../../editor/src/modules/language/outline/outline-note.ts';

test('outlineCutText counts what was left out, and is null when nothing was', () => {
  assert.equal(outlineCutText(0), null);
  assert.equal(
    outlineCutText(1),
    'The outline was too large to send whole: its last symbol, and its author row, are left out.'
  );
  assert.equal(
    outlineCutText(4520),
    'The outline was too large to send whole: its last 4,520 symbols, and their author rows, are left out.'
  );
});

test('the outline note shows once per cut count, and clears when an outline arrives whole', () => {
  const log: string[] = [];
  const note = outlineCutNotifier(
    (text) => log.push(`show ${/\d[\d,]*/u.exec(text)?.[0] ?? '1'}`),
    () => log.push('clear')
  );
  note(0);
  note(4520);
  // Asked again after an edit: the same cut does not bring back a note the person dismissed.
  note(4520);
  note(4521);
  note(0);
  note(0);
  assert.deepEqual(log, ['show 4,520', 'show 4,521', 'clear']);
});
