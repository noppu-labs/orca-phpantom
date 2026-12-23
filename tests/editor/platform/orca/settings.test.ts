import { assert, test } from 'orca/testing';

import { watchSettings } from '../../../../editor/src/platform/orca/settings.ts';
import { turn } from '../../../helpers/turn.ts';

/** Orca's settings with each read left open, so a test decides which answers first. */
function openSettings() {
  const answers: { resolve: (value: unknown) => void; reject: (reason: Error) => void }[] = [];
  const listeners = new Set<() => void>();
  return {
    answers,
    change: () => {
      for (const listener of listeners) listener();
    },
    listeners,
    settings: {
      get: async () =>
        new Promise<unknown>((resolve, reject) => {
          answers.push({ reject, resolve });
        }),
      onDidChange(listener: () => void) {
        listeners.add(listener);
        return {
          dispose: () => {
            listeners.delete(listener);
          },
        };
      },
    },
  };
}

function watched() {
  const fake = openSettings();
  const applied: unknown[] = [];
  const watching = watchSettings(
    async (settings) => settings.get('any'),
    'fallback',
    (value) => applied.push(value),
    fake.settings
  );
  return { ...fake, applied, watching };
}

test('tells the value read at the start and after each change', async () => {
  const { answers, applied, change } = watched();
  answers[0].resolve('first');
  await turn();
  change();
  answers[1].resolve('second');
  await turn();
  assert.deepEqual(applied, ['first', 'second']);
});

test('tells the fallback when a read fails, and still follows the next change', async () => {
  const { answers, applied, change } = watched();
  answers[0].reject(new Error('settings unavailable'));
  await turn();
  change();
  answers[1].resolve('read');
  await turn();
  assert.deepEqual(applied, ['fallback', 'read']);
});

test('drops an answer, or a failure, that arrives after a later read', async () => {
  const { answers, applied, change } = watched();
  change();
  change();
  answers[2].resolve('latest');
  await turn();
  answers[0].resolve('stale');
  answers[1].reject(new Error('settings unavailable'));
  await turn();
  assert.deepEqual(applied, ['latest']);
});

test('tells nothing after dispose, and stops listening', async () => {
  const { answers, applied, change, listeners, watching } = watched();
  watching.dispose();
  answers[0].resolve('late');
  change();
  await turn();
  assert.deepEqual(applied, []);
  assert.equal(listeners.size, 0);
  assert.equal(answers.length, 1);
});
