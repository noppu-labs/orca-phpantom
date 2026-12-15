import { assert, mockEditorHost, test } from 'orca/testing';

import { frameHost, watchAuthorLens, watchCodeLenses } from '../../editor/src/frame-host.ts';
import { bindDocument, type TextView } from '../../editor/src/sync.ts';

function view(): TextView & { type: (text: string) => void } {
  let value = '';
  const listeners = new Set<() => void>();
  return {
    getValue: () => value,
    applyOutside: (s) => {
      value = value.slice(0, s.start) + s.text + value.slice(s.end);
    },
    onUserChange(listener) {
      listeners.add(listener);
      return {
        dispose: () => {
          listeners.delete(listener);
        },
      };
    },
    type(text) {
      value = text;
      for (const l of listeners) l();
    },
  };
}

test('hears a save without holding up the edits it saves', async () => {
  const host = mockEditorHost({ text: '<?php\n' });
  const text = view();
  const doc = await bindDocument(text);
  let saves = 0;
  const saved = frameHost().onSaved(() => (saves += 1));
  text.type('<?php\necho 1;\n');
  await host.flush();
  assert.equal(saves, 1);
  assert.equal(host.text, '<?php\necho 1;\n');
  saved.dispose();
  await host.flush();
  assert.equal(saves, 1);
  doc.dispose();
  host.dispose();
});

// Settings as the frame reads them: one value per read, and listeners to tell of a change.
function fakeSettings(first: unknown) {
  const listeners = new Set<() => void>();
  const state = { asked: [] as string[], fail: false, value: first };
  return {
    state,
    change(value: unknown) {
      state.value = value;
      for (const listener of listeners) listener();
    },
    listeners,
    settings: {
      get: async (key: string) => {
        state.asked.push(key);
        if (state.fail) throw new Error('settings unavailable');
        return state.value;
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
const turn = async (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

test('code lenses are on unless the setting is false, and follow each change of it', async () => {
  for (const [value, on] of [
    [undefined, true],
    [true, true],
    ['no', true],
    [false, false],
  ] as const) {
    const fake = fakeSettings(value);
    const applied: boolean[] = [];
    watchCodeLenses((wanted) => applied.push(wanted), fake.settings);
    await turn();
    assert.deepEqual(applied, [on], String(value));
    assert.deepEqual(fake.state.asked, ['codeLenses']);
  }
  const fake = fakeSettings(true);
  const applied: boolean[] = [];
  const watching = watchCodeLenses((wanted) => applied.push(wanted), fake.settings);
  await turn();
  fake.change(false);
  await turn();
  fake.change(true);
  await turn();
  assert.deepEqual(applied, [true, false, true]);
  watching.dispose();
  assert.equal(fake.listeners.size, 0);
});

test('code lenses stay on when the setting cannot be read', async () => {
  const fake = fakeSettings(false);
  fake.state.fail = true;
  const applied: boolean[] = [];
  watchCodeLenses((wanted) => applied.push(wanted), fake.settings);
  await turn();
  assert.deepEqual(applied, [true]);
});

test('a slow read of the setting never overrides a later one, and nothing is applied after dispose', async () => {
  const answers: ((value: unknown) => void)[] = [];
  let changed = (): void => {};
  const settings = {
    get: async () =>
      new Promise<unknown>((resolve) => {
        answers.push(resolve);
      }),
    onDidChange(listener: () => void) {
      changed = listener;
      return { dispose: () => {} };
    },
  };
  const applied: boolean[] = [];
  const watching = watchCodeLenses((wanted) => applied.push(wanted), settings);
  changed();
  // The second read answers first; the first one's older answer arrives after it.
  answers[1]?.(false);
  await turn();
  answers[0]?.(true);
  await turn();
  assert.deepEqual(applied, [false]);
  changed();
  watching.dispose();
  answers[2]?.(true);
  await turn();
  assert.deepEqual(applied, [false]);
});

function keyedSettings(values: Record<string, unknown>) {
  const listeners = new Set<() => void>();
  // `failing` names the keys whose reads fail; `fail` fails them all.
  const state = { asked: [] as string[], fail: false, failing: [] as string[], values };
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
        if (state.fail || state.failing.includes(key)) throw new Error('settings unavailable');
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

test('authorLens is read again a while after a failed read', async () => {
  const fake = keyedSettings({ authorLens: true });
  fake.state.failing = ['authorLens'];
  const applied: unknown[] = [];
  const watching = watchAuthorLens((state) => applied.push(state), fake.settings, 1);
  try {
    await turn();
    assert.deepEqual(applied, [{ mode: 'lines', on: false }]);
    fake.state.failing = [];
    await wait(20);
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
  const applied: unknown[] = [];
  const watching = watchAuthorLens((state) => applied.push(state), fake.settings, 1);
  await turn();
  watching.dispose();
  const asked = fake.state.asked.length;
  await wait(20);
  assert.equal(fake.state.asked.length, asked);
  assert.equal(applied.length, 1);
});
