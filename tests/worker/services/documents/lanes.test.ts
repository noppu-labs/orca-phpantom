import { assert, test } from 'orca/testing';

import { DocumentLanes } from '../../../../src/services/documents/lanes.ts';
import { turn } from '../../../helpers/turn.ts';

test('tasks of one document run in turn, and of two at the same time', async () => {
  const lanes = new DocumentLanes();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let secondRan = false;
  let otherRan = false;
  const first = lanes.run('d1', async () => {
    await gate;
    return 'first';
  });
  const second = lanes.run('d1', async () => {
    secondRan = true;
    return 'second';
  });
  const other = lanes.run('d2', async () => {
    otherRan = true;
    return 'other';
  });
  await turn();
  assert.equal(otherRan, true);
  assert.equal(secondRan, false);
  release();
  assert.deepEqual(await Promise.all([first, second, other]), ['first', 'second', 'other']);
  assert.equal(secondRan, true);
});

test('a task that fails does not hold up the next', async () => {
  const lanes = new DocumentLanes();
  await assert.rejects(
    lanes.run('d1', async () => {
      throw new Error('boom');
    }),
    /boom/u
  );
  assert.equal(await lanes.run('d1', async () => 'next'), 'next');
});
