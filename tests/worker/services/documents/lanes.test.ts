import { assert, test } from 'orca/testing';

import { DocumentLanes } from '../../../../src/services/documents/lanes.ts';
import { gate } from '../../../helpers/gate.ts';
import { turn } from '../../../helpers/turn.ts';

test('tasks of one document run in turn, and of two at the same time', async () => {
  const lanes = new DocumentLanes();
  const hold = gate();
  let secondRan = false;
  let otherRan = false;
  const first = lanes.run('d1', async () => {
    await hold.opened();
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
  hold.open();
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

test('a third task waits for the second after the first has finished', async () => {
  const lanes = new DocumentLanes();
  const hold = gate();
  let thirdRan = false;
  await lanes.run('d1', async () => undefined);
  const first = lanes.run('d1', async () => undefined);
  const second = lanes.run('d1', async () => hold.opened());
  await first;
  await turn();
  const third = lanes.run('d1', async () => {
    thirdRan = true;
  });
  await turn();
  assert.equal(thirdRan, false);
  hold.open();
  await Promise.all([second, third]);
  assert.equal(thirdRan, true);
});
