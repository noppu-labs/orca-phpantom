import assert from 'node:assert/strict';
import { test } from 'node:test';

import { featureContext } from '../../../../../editor/src/modules/language/lsp/feature.ts';

interface Asked {
  how: string;
  method: string;
  params: object;
  signal: AbortSignal;
  options: object;
}

const model = {
  getLanguageId: () => 'php',
  uri: { toString: () => 'inmemory://model/1' },
};

/** A feature over a stand-in bridge that records what it is asked, and answers when `answer` is called. */
function setup() {
  const asked: Asked[] = [];
  let answer: (value: unknown) => void = () => {};
  const record =
    (how: string) =>
    async (method: string, params: object, signal: AbortSignal, options: object) => {
      asked.push({ how, method, options, params, signal });
      return new Promise((resolve) => {
        answer = resolve;
      });
    };
  const bridge = {
    ask: record('ask'),
    askDetailed: record('askDetailed'),
    status: null as { state: string; uri?: string } | null,
  };
  const feature = featureContext({ model } as never, bridge as never, { hoverProvider: true });
  return { answer: (value: unknown) => answer(value), asked, bridge, feature };
}

/** A token Monaco has not cancelled, and what cancels it. */
function cancellable() {
  const listeners = new Set<() => void>();
  const token = {
    isCancellationRequested: false,
    onCancellationRequested: (listener: () => void) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
  const cancel = (): void => {
    for (const listener of listeners) listener();
  };
  return { cancel, listeners, token };
}

test("only the editor's own model is ours", () => {
  const { feature } = setup();
  assert.equal(feature.ours(model as never), true);
  assert.equal(feature.ours({ ...model } as never), false);
  assert.equal(feature.language, 'php');
  assert.equal(feature.modelUri, 'inmemory://model/1');
});

test("the document's URI is the bridge's, and empty until it is ready", () => {
  const { bridge, feature } = setup();
  assert.equal(feature.documentUri(), '');
  bridge.status = { state: 'pending' };
  assert.equal(feature.documentUri(), '');
  bridge.status = { state: 'ready', uri: 'file:///w/A.php' };
  assert.equal(feature.documentUri(), 'file:///w/A.php');
  bridge.status = { state: 'ready', uri: 'file:///other/A.php' };
  assert.equal(feature.documentUri(), 'file:///other/A.php');
});

for (const how of ['ask', 'askDetailed'] as const) {
  test(`a cancelled token aborts the request's signal: ${how}`, async () => {
    const { answer, asked, feature } = setup();
    const { cancel, listeners, token } = cancellable();
    const pending = feature[how]('textDocument/hover', {}, token, { kind: 'passive' });
    assert.equal(asked[0].signal.aborted, false);
    cancel();
    assert.equal(asked[0].signal.aborted, true);
    answer(null);
    assert.equal(await pending, null);
    // Nothing keeps listening to a token whose request is over.
    assert.equal(listeners.size, 0);
  });

  test(`the kind and the options reach the bridge as given: ${how}`, async () => {
    const { answer, asked, feature } = setup();
    const params = { position: { character: 0, line: 0 } };
    const options = { kind: 'user', silent: true, timeoutMs: 5 } as const;
    const pending = feature[how]('textDocument/rename', params, cancellable().token, options);
    answer('the answer');
    assert.equal(await pending, 'the answer');
    const [{ signal: _signal, ...rest }] = asked;
    assert.deepEqual(rest, { how, method: 'textDocument/rename', options, params });
  });
}
