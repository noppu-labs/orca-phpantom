import { assert, test } from 'orca/testing';

import { GitLocator } from '../../../src/services/git-locator.ts';

test('two callers share one lookup and one log line', async () => {
  let lookups = 0;
  const logs: string[] = [];
  const locator = new GitLocator({
    find: async () => {
      lookups += 1;
      return null;
    },
    log: (message) => {
      logs.push(message);
    },
  });
  assert.deepEqual(await Promise.all([locator.path(), locator.path()]), [null, null]);
  assert.equal(lookups, 1);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Git not found/u);
});

test('after forget, it looks again', async () => {
  let lookups = 0;
  const logs: string[] = [];
  const locator = new GitLocator({
    find: async () => {
      lookups += 1;
      return null;
    },
    log: (message) => {
      logs.push(message);
    },
  });
  assert.equal(await locator.path(), null);
  locator.forget();
  assert.equal(await locator.path(), null);
  assert.equal(lookups, 2);
  assert.equal(logs.length, 2);
});
