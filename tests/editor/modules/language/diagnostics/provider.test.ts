import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  diagnosticsOf,
  showDiagnostics,
} from '../../../../../editor/src/modules/language/diagnostics/provider.ts';

const range = { start: { line: 3, character: 0 }, end: { line: 3, character: 9 } };

/** The markers set on a stand-in model, and what makes the bridge publish or change state. */
function setup() {
  const markers: { owner: string; list: unknown[] }[] = [];
  const model = {};
  const monaco = {
    editor: {
      setModelMarkers: (_model: unknown, owner: string, list: unknown[]) => {
        markers.push({ list, owner });
      },
    },
  };
  let publish: (diagnostics: unknown[]) => void = () => {};
  let turn: (status: { state: string }) => void = () => {};
  const bridge = {
    onDiagnostics: (listener: typeof publish) => {
      publish = listener;
      return { dispose: () => {} };
    },
    onStatus: (listener: typeof turn) => {
      turn = listener;
      return { dispose: () => {} };
    },
  };
  showDiagnostics({ model, monaco } as never, bridge as never);
  return {
    kept: () => diagnosticsOf(model as never),
    markers,
    publish: (diagnostics: unknown[]) => {
      publish(diagnostics);
    },
    turn: (state: string) => {
      turn({ state });
    },
  };
}

test('diagnostics become markers and are kept as sent', () => {
  const { kept, markers, publish } = setup();
  assert.deepEqual(kept(), []);
  const unused = { data: { id: 7 }, message: 'Unused import', range, severity: 2 };
  publish([unused]);
  assert.deepEqual(markers, [
    {
      list: [
        {
          endColumn: 10,
          endLineNumber: 4,
          message: 'Unused import',
          severity: 4,
          startColumn: 1,
          startLineNumber: 4,
        },
      ],
      owner: 'phpantom',
    },
  ]);
  // The same object, `data` included: a code action request sends it back as PHPantom sent it.
  assert.equal(kept()[0], unused);
});

test('markers go when PHPantom stops being ready', () => {
  const { kept, markers, publish, turn } = setup();
  publish([{ message: 'm', range }]);
  turn('ready');
  assert.equal(markers.length, 1);
  turn('error');
  assert.deepEqual(markers.at(-1), { list: [], owner: 'phpantom' });
  assert.deepEqual(kept(), []);
});

test('one malformed diagnostic does not hide the others', () => {
  const { kept, markers, publish } = setup();
  const good = { message: 'm', range };
  publish([good, null, { message: 'no range' }]);
  assert.equal(markers.at(-1)?.list.length, 1);
  assert.deepEqual(kept(), [good]);
});
