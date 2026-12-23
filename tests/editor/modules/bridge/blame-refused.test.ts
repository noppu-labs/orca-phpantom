import { assert, test } from 'orca/testing';

import { BlameRefusedError } from '../../../../editor/src/modules/bridge/blame-refused.ts';

test('a refusal is an Error that names its reason', () => {
  const refusal = new BlameRefusedError('rate-limited');
  assert.ok(refusal instanceof Error);
  assert.equal(refusal.name, 'BlameRefusedError');
  assert.equal(refusal.message, 'Git blame unavailable: rate-limited');
});
