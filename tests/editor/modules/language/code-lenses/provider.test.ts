// oxlint-disable-next-line eslint/max-classes-per-file -- the fake Monaco needs its own Emitter and CancellationTokenSource classes, which the provider constructs with new
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LspBridge } from '../../../../../editor/src/modules/bridge/bridge.ts';
import {
  OPEN_LENS,
  registerCodeLenses,
} from '../../../../../editor/src/modules/language/code-lenses/provider.ts';
import { featureContext } from '../../../../../editor/src/modules/language/lsp/feature.ts';
import type { EditorContext } from '../../../../../editor/src/platform/monaco/editor-context.ts';

// A Monaco that keeps the lens provider and the command registered, a bridge that answers from a table, and a command runner that records what it ran.

const DOCUMENT = 'file:///w/app/A.php';
const MODEL = 'inmemory://model/1';
const disposable = { dispose: () => {} };
const token = { isCancellationRequested: false, onCancellationRequested: () => disposable };
const at = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to },
});
const place = (file: string, line: number) => ({
  uri: `file:///w/app/${file}.php`,
  range: at(line, 4, 9),
});
const show = (title: string, ...args: unknown[]) => ({
  title,
  command: 'editor.action.showReferences',
  arguments: args,
});

interface Options {
  language?: string;
  capabilities?: Record<string, unknown>;
  answers?: Record<string, unknown>;
  truncated?: number;
}

function setup(options: Options = {}) {
  const answers = options.answers ?? {};
  const state = { version: 1 };
  const asked: { method: string; params: any; kind: unknown }[] = [];
  const ran: { id: string; args: any[] }[] = [];
  const steps: string[] = [];
  const fired: unknown[] = [];
  const refreshListeners: ((kinds: string[]) => void)[] = [];
  let provider: any = null;
  const commands = new Map<string, (...args: any[]) => unknown>();
  class Emitter {
    public event = () => disposable;
    public fire(value: unknown) {
      fired.push(value);
    }
    public dispose() {
      // Nothing to release.
    }
  }
  const model = {
    getLanguageId: () => options.language ?? 'php',
    getVersionId: () => state.version,
    uri: { toString: () => MODEL },
  };
  const monaco = {
    CancellationTokenSource: class {
      public token = token;
    },
    Emitter,
    Uri: { parse: (value: string) => ({ toString: () => value }) },
    editor: {
      registerCommand: (id: string, handler: (...args: any[]) => unknown) => {
        commands.set(id, handler);
        return { dispose: () => commands.delete(id) };
      },
    },
    languages: {
      registerCodeLensProvider: (_language: string, registered: unknown) => {
        provider = registered;
        return {
          dispose: () => {
            provider = null;
          },
        };
      },
    },
  };
  const ctx = {
    commandRunner:
      () =>
      async (id: string, ...args: unknown[]) => {
        steps.push('run');
        ran.push({ args, id });
      },
    docId: 'd1',
    editor: {
      focus: () => {
        steps.push('focus');
      },
    },
    language: options.language ?? 'php',
    model,
    monaco,
  } as unknown as EditorContext;
  const answer = async (method: string, params: object, _signal: unknown, ask: any) => {
    asked.push({ kind: ask?.kind, method, params });
    const result = method in answers ? answers[method] : null;
    return result === null ? null : { result, truncated: options.truncated ?? 0 };
  };
  const bridge = {
    ask: async (method: string, params: object, signal: unknown, ask: unknown) =>
      (await answer(method, params, signal, ask))?.result ?? null,
    askDetailed: answer,
    onRefresh: (listener: (kinds: string[]) => void) => {
      refreshListeners.push(listener);
      return disposable;
    },
    status: { capabilities: {}, session: 's', state: 'ready', uri: DOCUMENT },
  } as unknown as LspBridge;
  const previewed: { uri: string }[][] = [];
  const withPreviews = async (locations: { uri: string }[]) => {
    steps.push('previews');
    previewed.push(locations);
    return locations;
  };
  const registered = registerCodeLenses(
    featureContext(
      ctx,
      bridge,
      options.capabilities ?? { codeLensProvider: { resolveProvider: true } }
    ),
    withPreviews as never
  );
  return {
    answers,
    asked,
    commands,
    fired,
    model,
    previewed,
    provider: () => provider,
    ran,
    refresh: (kinds: string[]) => {
      for (const listener of refreshListeners) listener(kinds);
    },
    registered,
    state,
    steps,
  };
}

test('nothing is registered in Blade, or when the server offers no lenses', () => {
  assert.equal(setup({ language: 'blade' }).provider(), null);
  const none = setup({ capabilities: {} });
  assert.equal(none.provider(), null);
  assert.equal(none.commands.size, 0);
});

test('disposing takes the provider and the command away again', () => {
  const made = setup();
  assert.notEqual(made.provider(), null);
  assert.ok(made.commands.has(OPEN_LENS));
  made.registered.dispose();
  assert.equal(made.provider(), null);
  assert.equal(made.commands.size, 0);
});

test('lenses become Monaco lenses: a link where there is somewhere to go, text where there is not', async () => {
  const factory = place('InvitationFactory', 0);
  const made = setup({
    answers: {
      'textDocument/codeLens': [
        {
          range: at(36, 0, 0),
          command: show('Factory: InvitationFactory', factory.uri, at(0, 0, 0).start, [factory]),
        },
        { range: at(41, 0, 0), command: { title: '- references', command: '' } },
        { range: at(47, 0, 0), command: show('0 references', DOCUMENT, at(47, 20, 20).start, []) },
        {
          range: at(53, 0, 0),
          command: show('2 references', DOCUMENT, at(53, 20, 20).start, [
            place('B', 3),
            { uri: DOCUMENT, range: at(60, 8, 12) },
          ]),
        },
        { range: at(36, 0, 0), data: { kind: 'phpReferences' } },
      ],
    },
  });
  const list = await made.provider().provideCodeLenses(made.model, token);
  assert.deepEqual(made.asked, [
    { kind: 'background', method: 'textDocument/codeLens', params: {} },
  ]);
  assert.deepEqual(
    list.lenses.map((lens: any) => lens.command),
    [
      {
        id: OPEN_LENS,
        title: 'Factory: InvitationFactory',
        // No anchor of its own: the lens's line.
        arguments: [
          { lineNumber: 37, column: 1 },
          [
            {
              uri: factory.uri,
              range: { startLineNumber: 1, startColumn: 5, endLineNumber: 1, endColumn: 10 },
            },
          ],
          0,
        ],
      },
      { id: '', title: '- references' },
      { id: '', title: '0 references' },
      {
        id: OPEN_LENS,
        title: '2 references',
        arguments: [
          { lineNumber: 54, column: 21 },
          [
            {
              uri: 'file:///w/app/B.php',
              range: { startLineNumber: 4, startColumn: 5, endLineNumber: 4, endColumn: 10 },
            },
            // A place in this document points at the editor's model.
            {
              uri: MODEL,
              range: { startLineNumber: 61, startColumn: 9, endLineNumber: 61, endColumn: 13 },
            },
          ],
          0,
        ],
      },
      undefined,
    ]
  );
  assert.deepEqual(list.lenses[0].range, {
    startLineNumber: 37,
    startColumn: 1,
    endLineNumber: 37,
    endColumn: 1,
  });
});

test('another model (a peeked file) gets no lenses, and nothing is asked', async () => {
  const made = setup({ answers: { 'textDocument/codeLens': [] } });
  assert.equal(await made.provider().provideCodeLenses({ uri: 'other' }, token), null);
  assert.deepEqual(made.asked, []);
});

test('an unresolved lens is resolved with what the server sent, once, and says how many places were cut', async () => {
  const raw = { range: at(36, 0, 0), data: { kind: 'phpReferences', uri: DOCUMENT } };
  const made = setup({
    answers: {
      'codeLens/resolve': {
        ...raw,
        command: show('261 references', DOCUMENT, at(36, 12, 12).start, [
          place('B', 3),
          place('C', 5),
        ]),
      },
      'textDocument/codeLens': [raw],
    },
    truncated: 259,
  });
  const list = await made.provider().provideCodeLenses(made.model, token);
  const [lens] = list.lenses;
  const resolved = await made.provider().resolveCodeLens(made.model, lens, token);
  // The same object, so Monaco sees it as resolved from now on.
  assert.equal(resolved, lens);
  assert.deepEqual(made.asked[1], { kind: 'background', method: 'codeLens/resolve', params: raw });
  assert.equal(lens.command.title, '261 references');
  assert.equal(lens.command.arguments[1].length, 2);
  assert.equal(lens.command.arguments[2], 259);
  await made.provider().resolveCodeLens(made.model, lens, token);
  assert.equal(made.asked.length, 2);
});

test('a resolve with no answer leaves the lens as it was, to be asked again', async () => {
  const made = setup({
    answers: { 'textDocument/codeLens': [{ range: at(3, 0, 0), data: { kind: 'phpReferences' } }] },
  });
  const list = await made.provider().provideCodeLenses(made.model, token);
  const [lens] = list.lenses;
  assert.equal(await made.provider().resolveCodeLens(made.model, lens, token), lens);
  assert.equal(lens.command, undefined);
  made.answers['codeLens/resolve'] = {
    range: at(3, 0, 0),
    command: { title: '0 references', command: '' },
  };
  await made.provider().resolveCodeLens(made.model, lens, token);
  assert.deepEqual(lens.command, { id: '', title: '0 references' });
});

test('a server that resolves nothing gets no resolve requests', () => {
  const made = setup({ capabilities: { codeLensProvider: true } });
  assert.equal(made.provider().resolveCodeLens, undefined);
});

// Why: an empty answer removes every lens and moves each line of the file up; Orca holding a call back is not "no lenses".
test('with no answer the lenses shown stay while the text is the same', async () => {
  const made = setup({
    answers: {
      'textDocument/codeLens': [
        { range: at(3, 0, 0), command: { title: '- references', command: '' } },
      ],
    },
  });
  const first = await made.provider().provideCodeLenses(made.model, token);
  made.answers['textDocument/codeLens'] = null;
  const again = await made.provider().provideCodeLenses(made.model, token);
  assert.deepEqual(again.lenses, first.lenses);
});

// Why: the bridge gives no answer when the text changed while a request waited, and Monaco cancels that request only when its next one starts.
test('with no answer for a changed text the request stays open until Monaco cancels it, so no empty list is shown', async () => {
  const made = setup({
    answers: {
      'textDocument/codeLens': [
        { range: at(3, 0, 0), command: { title: '- references', command: '' } },
      ],
    },
  });
  await made.provider().provideCodeLenses(made.model, token);
  made.answers['textDocument/codeLens'] = null;
  made.state.version = 2;
  let cancel = (): void => {};
  const live = {
    isCancellationRequested: false,
    onCancellationRequested: (listener: () => void) => {
      cancel = listener;
      return disposable;
    },
  };
  let settled: unknown = 'open';
  const pending = made
    .provider()
    .provideCodeLenses(made.model, live)
    .then((value: unknown) => {
      settled = value;
    });
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(settled, 'open');
  cancel();
  await pending;
  assert.equal(settled, null);
  // A request Monaco already gave up on settles at once.
  assert.equal(
    await made.provider().provideCodeLenses(made.model, { ...live, isCancellationRequested: true }),
    null
  );
});

test('an answer that is no list still holds the lens request open', async () => {
  const made = setup({ answers: { 'textDocument/codeLens': { lenses: [] } } });
  let settled = false;
  const pending = made
    .provider()
    .provideCodeLenses(made.model, token)
    .then(() => {
      settled = true;
    });
  await Promise.race([
    pending,
    new Promise((resolve) => {
      setImmediate(resolve);
    }),
  ]);
  assert.equal(settled, false);
});

test('a lens whose command is malformed is left out', async () => {
  const made = setup({
    answers: {
      'textDocument/codeLens': [
        { range: at(3, 0, 0), command: { title: 7, command: '' } },
        { range: at(5, 0, 0), command: { title: '- references', command: '' } },
      ],
    },
  });
  const list = await made.provider().provideCodeLenses(made.model, token);
  assert.deepEqual(
    list.lenses.map((lens: any) => lens.command.title),
    ['- references']
  );
});

test('a lens refresh from the server asks Monaco to fetch the lenses again; other refreshes do not', () => {
  const made = setup();
  made.refresh(['semanticTokens', 'inlayHints']);
  assert.equal(made.fired.length, 0);
  made.refresh(['codeLens']);
  assert.deepEqual(made.fired, [made.provider()]);
});

const accessor = { get: () => null };
// The command returns at once, as Monaco expects; what it started is done a turn later.
const click = async (made: ReturnType<typeof setup>, ...args: unknown[]): Promise<void> => {
  made.commands.get(OPEN_LENS)?.(accessor, ...args);
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
};

test('a lens with one place goes there without reading any file first', async () => {
  const made = setup();
  const anchor = { lineNumber: 37, column: 1 };
  const range = { startLineNumber: 1, startColumn: 5, endLineNumber: 1, endColumn: 10 };
  await click(made, anchor, [{ uri: 'file:///w/app/B.php', range }], 0);
  assert.deepEqual(made.steps, ['focus', 'run']);
  const [run] = made.ran;
  assert.equal(run?.id, 'editor.action.goToLocations');
  assert.equal(String(run?.args[0]), MODEL);
  assert.deepEqual(run?.args[1], anchor);
  assert.equal(String(run?.args[2][0].uri), 'file:///w/app/B.php');
  assert.deepEqual(run?.args[2][0].range, range);
  assert.equal(run?.args[3], 'peek');
});

test('a lens with several places reads their files for the peek first, then shows them from the editor', async () => {
  const made = setup();
  const range = { startLineNumber: 4, startColumn: 5, endLineNumber: 4, endColumn: 10 };
  const places = [
    { uri: 'file:///w/app/B.php', range },
    { uri: MODEL, range },
  ];
  await click(made, { lineNumber: 54, column: 21 }, places, 0);
  assert.deepEqual(made.steps, ['previews', 'focus', 'run']);
  assert.deepEqual(made.previewed, [places]);
  const [run] = made.ran;
  assert.equal(run?.args[2].length, 2);
  // The place in this document is the editor's own model, not a second one.
  assert.equal(run?.args[2][1].uri, made.model.uri);
});

test('a click that carries anything but a position and places does nothing', async () => {
  const made = setup();
  await click(made, 'here', [], 0);
  await click(made, { lineNumber: 1, column: 1 }, 'B', 0);
  await click(made, { lineNumber: 1, column: 1 }, [], 0);
  const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1 };
  await click(made, { lineNumber: 1, column: 1 }, [{ uri: 'file:///w/app/B.php', range }], 0);
  assert.deepEqual(made.steps, []);
});
