import { assert, test } from 'orca/testing';

import { fitAnswer } from '../../../src/services/fit-answer.ts';

test('an answer that fits is passed on as it is', () => {
  const result = { contents: { kind: 'markdown', value: 'ok' } };
  const answer = fitAnswer('textDocument/hover', result);
  assert.ok('result' in answer);
  assert.equal(answer.result, result);
  assert.deepEqual(answer, { result });
});

test('a completion list that is too big is marked incomplete', () => {
  const result = {
    isIncomplete: false,
    items: Array.from({ length: 5000 }, (_, index) => ({
      label: `item${index}`,
      detail: 'x'.repeat(400),
    })),
  };
  const answer = fitAnswer('textDocument/completion', result);
  assert.ok('result' in answer);
  const cut = answer.result as {
    isIncomplete: boolean;
    items: { label: string }[];
  };
  assert.equal(cut.isIncomplete, true);
  assert.ok(cut.items.length > 1000 && cut.items.length < 5000);
  assert.equal(cut.items[0].label, 'item0');
});

test('an answer that cannot be cut is refused', () => {
  const result = 'x'.repeat(1024 * 1024);
  assert.deepEqual(fitAnswer('textDocument/formatting', result), { error: 'too_large' });
});
