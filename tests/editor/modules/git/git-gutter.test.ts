import { mock } from 'node:test';

import { afterEach, assert, test } from 'orca/testing';

import {
  BACKOFF_TICKS,
  EDIT_DELAY_MS,
  gutterRanges,
  installGitGutter,
  MISSES_BEFORE_BACKOFF,
  REFRESH_MS,
} from '../../../../editor/src/modules/git/git-gutter.ts';

const span = (startLineNumber: number, endLineNumberExclusive: number) => ({
  startLineNumber,
  endLineNumberExclusive,
});

test('a replacement with extra lines marks the replacement blue and the additions green', () => {
  assert.deepEqual(gutterRanges({ original: span(2, 3), modified: span(2, 5) }, 6), [
    { from: 2, to: 2, kind: 'modified' },
    { from: 3, to: 4, kind: 'added' },
  ]);
});

test('a deletion anchors above the next line, or below the last remaining line', () => {
  assert.deepEqual(gutterRanges({ original: span(1, 3), modified: span(1, 1) }, 2), [
    { from: 1, to: 1, kind: 'deleted' },
  ]);
  assert.deepEqual(gutterRanges({ original: span(3, 5), modified: span(3, 3) }, 2), [
    { from: 2, to: 2, kind: 'deleted-after' },
  ]);
});

test('an insertion after the last line marks only added lines', () => {
  assert.deepEqual(gutterRanges({ original: span(3, 3), modified: span(3, 5) }, 4), [
    { from: 3, to: 4, kind: 'added' },
  ]);
});

type Baseline = { id: string; text?: string } | { detached: true } | null;

/** The gutter against plain fakes; time is the test's, through mock timers. */
function gutter(
  answers: (call: number) => Baseline | Error,
  options: { hidden?: boolean; computeDiff?: () => Promise<unknown> } = {}
) {
  const log = { set: 0, clear: 0, calls: 0, previous: [] as (string | null)[] };
  const listeners = new Set<() => void>();
  const focusListeners = new Set<() => void>();
  const page = {
    hidden: options.hidden ?? false,
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener);
    },
    dispatch: () => {
      // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may remove itself while it runs
      for (const listener of [...listeners]) listener();
    },
    listeners,
  };
  const none = { dispose: () => undefined };
  const makeModel = (initial: string) => {
    const held = { text: initial };
    return {
      uri: { toString: () => 'model' },
      getValueLength: () => held.text.length,
      getLineCount: () => 1,
      getLineMaxColumn: () => 2,
      setValue: (next: string) => {
        held.text = next;
      },
      onDidChangeContent: () => none,
      dispose: () => undefined,
    };
  };
  const original = makeModel('');
  const ctx = {
    editor: {
      createDecorationsCollection: () => ({
        set: () => {
          log.set++;
        },
        clear: () => {
          log.clear++;
        },
      }),
      onDidFocusEditorWidget: (listener: () => void) => {
        focusListeners.add(listener);
        return none;
      },
    },
    model: makeModel('changed'),
    monaco: {
      editor: { createModel: () => original },
      Range: function Range() {
        return undefined;
      },
    },
  };
  const bridge = {
    gitBaseline: async (previous: string | null) => {
      log.previous.push(previous);
      const answer = answers(log.calls++);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const installed = installGitGutter(
    ctx as never,
    bridge,
    (options.computeDiff ?? (async () => ({ changes: [] }))) as never,
    page as never
  );
  const focus = (): void => {
    for (const listener of focusListeners) listener();
  };
  return { log, page, installed, focus };
}

/** Lets the refresh in flight finish. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
async function tick(count = 1): Promise<void> {
  for (let i = 0; i < count; i++) {
    mock.timers.tick(REFRESH_MS);
    await settle();
  }
}

afterEach(() => {
  mock.timers.reset();
});

const enable = (): void => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
};

test('a tab mounted hidden asks for its baseline once it becomes visible', async () => {
  enable();
  const { log, page, installed } = gutter(() => ({ id: 'a', text: 'x' }), { hidden: true });
  await settle();
  await tick(2);
  assert.equal(log.calls, 0);
  page.hidden = false;
  page.dispatch();
  await settle();
  assert.equal(log.calls, 1);
  installed.dispose();
});

test('three null answers back the poll off to every sixth tick', async () => {
  enable();
  const { log, installed } = gutter(() => null);
  await settle();
  // The mount and two ticks are the three misses.
  assert.equal(MISSES_BEFORE_BACKOFF, 3);
  await tick(MISSES_BEFORE_BACKOFF - 1);
  assert.equal(log.calls, 3);
  // Ticks that are not the BACKOFF_TICKS-th send nothing.
  await tick(BACKOFF_TICKS - 1);
  assert.equal(log.calls, 3);
  // The BACKOFF_TICKS-th sends.
  await tick();
  assert.equal(log.calls, 4);
  await tick(BACKOFF_TICKS - 1);
  assert.equal(log.calls, 4);
  await tick();
  assert.equal(log.calls, 5);
  installed.dispose();
});

test('focus and visibility refreshes send while backed off', async () => {
  enable();
  const { log, page, installed, focus } = gutter(() => null);
  await settle();
  await tick(MISSES_BEFORE_BACKOFF - 1);
  await tick(2);
  assert.equal(log.calls, 3);
  page.dispatch();
  await settle();
  assert.equal(log.calls, 4);
  focus();
  await settle();
  assert.equal(log.calls, 5);
  installed.dispose();
});

test('a non-null answer ends the backoff', async () => {
  enable();
  const { log, page, installed } = gutter((call) => (call < 3 ? null : { id: 'a', text: 'x' }));
  await settle();
  await tick(MISSES_BEFORE_BACKOFF - 1);
  assert.equal(log.calls, 3);
  // Backed off: a visibility refresh finds the file, and the next tick sends again.
  page.dispatch();
  await settle();
  assert.equal(log.calls, 4);
  await tick();
  assert.equal(log.calls, 5);
  await tick();
  assert.equal(log.calls, 6);
  installed.dispose();
});

test('an unavailable error is not a miss', async () => {
  enable();
  const { log, installed } = gutter(() => new Error('Git baseline unavailable'));
  await settle();
  await tick(MISSES_BEFORE_BACKOFF + 3);
  assert.equal(log.calls, 1 + MISSES_BEFORE_BACKOFF + 3);
  installed.dispose();
});

test('a detached answer keeps the marks and the id, and is not a miss', async () => {
  enable();
  const { log, installed } = gutter((call) =>
    call === 0 ? { id: 'a', text: 'x' } : { detached: true }
  );
  await settle();
  mock.timers.tick(EDIT_DELAY_MS);
  await settle();
  const { clear, set } = log;
  assert.ok(set > 0);
  await tick(MISSES_BEFORE_BACKOFF + 3);
  // No backoff: every tick sent.
  assert.equal(log.calls, 1 + MISSES_BEFORE_BACKOFF + 3);
  assert.equal(log.clear, clear);
  assert.deepEqual(
    log.previous.slice(1),
    Array.from({ length: MISSES_BEFORE_BACKOFF + 3 }, () => 'a')
  );
  installed.dispose();
});

test('refresh sends a request at once', async () => {
  enable();
  const { log, installed } = gutter(() => ({ id: 'a', text: 'x' }));
  await settle();
  assert.equal(log.calls, 1);
  await installed.refresh();
  assert.equal(log.calls, 2);
  assert.deepEqual(log.previous, [null, 'a']);
  installed.dispose();
});

test('a diff failure clears the marks and logs it', async () => {
  enable();
  const errors: unknown[][] = [];
  const logged = mock.method(console, 'error', (...args: unknown[]) => {
    errors.push(args);
  });
  try {
    const { log, installed } = gutter(() => ({ id: 'a', text: 'x' }), {
      computeDiff: async () => {
        throw new Error('diff broke');
      },
    });
    await settle();
    const cleared = log.clear;
    mock.timers.tick(EDIT_DELAY_MS);
    await settle();
    assert.ok(log.clear > cleared);
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.[0], 'PHPantom Git gutter diff failed');
    installed.dispose();
  } finally {
    logged.mock.restore();
  }
});

test('a diff that fails after dispose logs nothing', async () => {
  enable();
  const errors: unknown[][] = [];
  const logged = mock.method(console, 'error', (...args: unknown[]) => {
    errors.push(args);
  });
  try {
    let fail!: (error: Error) => void;
    const { installed } = gutter(() => ({ id: 'a', text: 'x' }), {
      computeDiff: async () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    });
    await settle();
    mock.timers.tick(EDIT_DELAY_MS);
    await settle();
    installed.dispose();
    fail(new Error('model disposed'));
    await settle();
    assert.deepEqual(errors, []);
  } finally {
    logged.mock.restore();
  }
});

test('dispose stops the poll and removes the visibility listener', async () => {
  enable();
  const { log, page, installed } = gutter(() => null);
  await settle();
  assert.equal(page.listeners.size, 1);
  installed.dispose();
  assert.equal(page.listeners.size, 0);
  await tick(3);
  assert.equal(log.calls, 1);
});
