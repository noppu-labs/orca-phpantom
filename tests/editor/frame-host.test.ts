import { assert, mockEditorHost, test } from 'orca/testing';

import { frameHost, watchCodeLenses } from '../../editor/src/frame-host.ts';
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
