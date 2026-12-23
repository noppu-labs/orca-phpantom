// oxlint-disable-next-line eslint/max-classes-per-file -- the fake Monaco needs its own Range and Emitter classes, which the providers construct with new
import assert from 'node:assert/strict';

import type { LspBridge } from '../../editor/src/modules/bridge/bridge.ts';
import {
  featureContext,
  type FeatureContext,
} from '../../editor/src/modules/language/lsp/feature.ts';
import type { EditorContext } from '../../editor/src/platform/monaco/editor-context.ts';

// Stand-ins for what a language provider is given: an editor, a bridge, a cancellation token and a position.

const disposable = { dispose: () => {} };

/** Everything made and not yet disposed, by name. */
function tracker() {
  const live = new Set<{ name: string }>();
  const track = (name: string) => {
    const entry = { name };
    live.add(entry);
    return {
      dispose: () => {
        live.delete(entry);
      },
    };
  };
  const alive = (): string[] => {
    const names = [...live].map(({ name }) => name);
    names.sort((left, right) => left.localeCompare(right));
    return names;
  };
  return { alive, track };
}

/** An editor whose Monaco records each provider registered. Registering the one named `refused` throws. */
function fakeContext(language = 'php', refused = '') {
  const { alive, track } = tracker();
  const registrations: { name: string; provider: any }[] = [];
  const languages = new Proxy(
    {
      CompletionItemKind: new Proxy({}, { get: (_target, key) => String(key) }),
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
      CompletionItemTag: { Deprecated: 1 },
      CodeActionTriggerType: { Invoke: 1, Auto: 2 },
    },
    {
      get(target, key) {
        if (typeof key === 'string' && key.startsWith('register')) {
          return (_language: string, provider: unknown) => {
            if (key === refused) throw new Error(`${key} refused`);
            registrations.push({ name: key, provider });
            return track(key);
          };
        }
        return Reflect.get(target, key);
      },
    }
  );
  class Range {
    public constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number
    ) {}
  }
  class Emitter {
    public dispose = track('Emitter').dispose;
    public event = () => disposable;
    public fire() {
      // The providers under test never listen to their own events.
    }
  }
  const monaco = {
    languages,
    Range,
    Emitter,
    Uri: { parse: (value: string) => ({ toString: () => value }) },
    editor: {
      getModel: () => null,
      createModel: () => track('createModel'),
      onDidCreateEditor: () => track('onDidCreateEditor'),
      registerCommand: () => track('registerCommand'),
      registerEditorOpener: () => track('registerEditorOpener'),
      setModelMarkers: () => {},
      EditorOption: { readOnly: 0 },
    },
  };
  const model = {
    getLanguageId: () => language,
    uri: { toString: () => 'inmemory://model/1' },
    getVersionId: () => 1,
    getValueInRange: () => 'name',
    getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
  };
  const ctx = {
    monaco,
    model,
    editor: { getOption: () => false },
    docId: 'd1',
    language,
  } as unknown as EditorContext;
  const provider = (name: string): any => {
    const found = registrations.find((registration) => registration.name === name);
    assert.ok(found, `${name} was not registered`);
    return found.provider;
  };
  return { alive, ctx, model, registrations, provider };
}

/** A bridge that answers each method from a table. */
function fakeBridge(answers: Record<string, unknown> = {}, truncated = 0) {
  const { alive, track } = tracker();
  const asked: { method: string; params: any; options: any }[] = [];
  const answer = (method: string): unknown => (method in answers ? answers[method] : null);
  const bridge = {
    status: { state: 'ready', uri: 'file:///w/A.php', session: 's', capabilities: {} },
    ask: async (method: string, params: object, _signal: unknown, options: object) => {
      asked.push({ method, options, params });
      return answer(method);
    },
    askDetailed: async (method: string, params: object, _signal: unknown, options: object) => {
      asked.push({ method, options, params });
      return { result: answer(method), truncated };
    },
    peek: async () => null,
    onRefresh: () => track('onRefresh'),
  };
  return { alive, bridge: bridge as unknown as LspBridge, asked, answers };
}

/** One feature registered over the stand-ins above. */
function registerFeature(
  register: (feature: FeatureContext) => unknown,
  capabilities: Record<string, unknown>,
  answers: Record<string, unknown> = {},
  language = 'php',
  truncated = 0
) {
  const context = fakeContext(language);
  const { bridge, asked } = fakeBridge(answers, truncated);
  register(featureContext(context.ctx, bridge, capabilities));
  return { ...context, asked };
}

const token = { isCancellationRequested: false, onCancellationRequested: () => disposable };
const position = { lineNumber: 1, column: 1 };
const FALSY = [undefined, false, null, 0, '', Number.NaN];

export { FALSY, fakeBridge, fakeContext, position, registerFeature, token };
