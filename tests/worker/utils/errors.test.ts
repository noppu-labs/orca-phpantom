import { assert, test } from 'orca/testing';

import { messageOf } from '../../../src/utils/errors.ts';

test('an error gives its message, anything else its text', () => {
  assert.equal(messageOf(new Error('boom')), 'boom');
  assert.equal(messageOf('a string'), 'a string');
  assert.equal(messageOf(42), '42');
  assert.equal(messageOf(null), 'null');
});
