import { assert, test } from 'orca/testing';

import { watchAuthorLens } from '../../../../editor/src/modules/git/author-setting.ts';

const turn = async (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

function keyedSettings(values: Record<string, unknown>) {
  const listeners = new Set<() => void>();
  // `failing` names the keys whose reads fail; `fail` fails them all.
  // `failures` says how many of the next reads of each key fail.
  const state = {
    asked: [] as string[],
    fail: false,
    failing: [] as string[],
    failures: {} as Record<string, number>,
    values,
  };
  return {
    state,
    change(next: Record<string, unknown>) {
      state.values = next;
      for (const listener of listeners) listener();
    },
    listeners,
    settings: {
      get: async (key: string) => {
        state.asked.push(key);
        const failures = state.failures[key] ?? 0;
        if (failures > 0) state.failures[key] = failures - 1;
        if (state.fail || state.failing.includes(key) || failures > 0) {
          throw new Error('settings unavailable');
        }
        return state.values[key];
      },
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

test('watchAuthorLens defaults on and lines, and reads recent', async () => {
  const fake = keyedSettings({});
  const applied: unknown[] = [];
  const watching = watchAuthorLens((state) => applied.push(state), fake.settings);
  await turn();
  assert.deepEqual(applied, [{ mode: 'lines', on: true }]);
  assert.deepEqual(fake.state.asked, ['authorLens', 'authorLensMode']);
  fake.change({ authorLens: true, authorLensMode: 'recent' });
  await turn();
  fake.change({ authorLens: false, authorLensMode: 'lines' });
  await turn();
  fake.change({ authorLens: 'no', authorLensMode: 'newest' });
  await turn();
  assert.deepEqual(applied, [
    { mode: 'lines', on: true },
    { mode: 'recent', on: true },
    { mode: 'lines', on: false },
    { mode: 'lines', on: true },
  ]);
  watching.dispose();
  assert.equal(fake.listeners.size, 0);
});

test('a failed read never turns the rows on', async () => {
  const fake = keyedSettings({ authorLens: true, authorLensMode: 'recent' });
  fake.state.fail = true;
  const applied: unknown[] = [];
  const watching = watchAuthorLens((state) => applied.push(state), fake.settings);
  await turn();
  assert.deepEqual(applied, [{ mode: 'lines', on: false }]);
  // Read once, the values hold when a later read fails.
  fake.state.fail = false;
  fake.change({ authorLens: true, authorLensMode: 'recent' });
  await turn();
  fake.state.fail = true;
  fake.change({ authorLens: false, authorLensMode: 'lines' });
  await turn();
  assert.deepEqual(applied, [
    { mode: 'lines', on: false },
    { mode: 'recent', on: true },
    { mode: 'recent', on: true },
  ]);
  watching.dispose();
});

test('authorLens set to false stays off when the mode cannot be read', async () => {
  const fake = keyedSettings({ authorLens: false, authorLensMode: 'recent' });
  fake.state.failing = ['authorLensMode'];
  const applied: unknown[] = [];
  const watching = watchAuthorLens((state) => applied.push(state), fake.settings);
  await turn();
  fake.change({ authorLens: false, authorLensMode: 'recent' });
  await turn();
  assert.deepEqual(applied, [
    { mode: 'lines', on: false },
    { mode: 'lines', on: false },
  ]);
  // A mode that cannot be read keeps the last one read and leaves on and off to authorLens.
  fake.state.failing = [];
  fake.change({ authorLens: true, authorLensMode: 'recent' });
  await turn();
  fake.state.failing = ['authorLensMode'];
  fake.change({ authorLens: true, authorLensMode: 'lines' });
  await turn();
  assert.deepEqual(applied.slice(2), [
    { mode: 'recent', on: true },
    { mode: 'recent', on: true },
  ]);
  watching.dispose();
});

const wait = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Waits for `done` to hold, checking every few milliseconds, and fails with `message` after 1 s. */
const until = async (done: () => boolean, message: string): Promise<void> => {
  const deadline = Date.now() + 1000;
  while (!done() && Date.now() < deadline) await wait(2);
  assert.ok(done(), message);
};

/**
 * Collects what a watch applies. A test awaiting `first` resumes before any timer runs, so a retry
 * the first answer starts is still pending then, however slow the machine.
 */
function collect(): { applied: unknown[]; apply: (state: unknown) => void; first: Promise<void> } {
  const applied: unknown[] = [];
  let settle = (): void => {};
  const first = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return {
    applied,
    apply(state) {
      applied.push(state);
      settle();
    },
    first,
  };
}

test('authorLens is read again a while after a failed read', async () => {
  const fake = keyedSettings({ authorLens: true });
  fake.state.failures = { authorLens: 1 };
  const { applied, apply, first } = collect();
  const watching = watchAuthorLens(apply, fake.settings, 1);
  try {
    await first;
    assert.deepEqual(applied, [{ mode: 'lines', on: false }]);
    await until(() => applied.length > 1, 'authorLens was not read again');
    assert.deepEqual(applied, [
      { mode: 'lines', on: false },
      { mode: 'lines', on: true },
    ]);
    // Once read, nothing is asked again until the settings change.
    const asked = fake.state.asked.length;
    await wait(20);
    assert.equal(fake.state.asked.length, asked);
  } finally {
    watching.dispose();
  }
});

test('dispose stops a pending read of authorLens', async () => {
  const fake = keyedSettings({ authorLens: true });
  fake.state.failing = ['authorLens'];
  const { applied, apply, first } = collect();
  const watching = watchAuthorLens(apply, fake.settings, 1);
  await first;
  watching.dispose();
  const asked = fake.state.asked.length;
  await wait(20);
  assert.equal(fake.state.asked.length, asked);
  assert.equal(applied.length, 1);
});
