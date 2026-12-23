import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  modelSource,
  toLspContentChange,
} from '../../../../editor/src/modules/document/model-source.ts';

interface ContentEvent {
  changes: { range: object; rangeLength: number; text: string }[];
  isFlush: boolean;
  isEolChange: boolean;
}

const change = {
  range: { startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 5 },
  rangeLength: 2,
  text: 'x',
};

/** A source over a stand-in model, with what its listener heard and a way to make the model report a change. */
function setup() {
  let report: (event: ContentEvent) => void = () => {};
  const model = {
    getValue: () => '<?php\n',
    getValueLength: () => 6,
    getVersionId: () => 4,
    onDidChangeContent: (listener: typeof report) => {
      report = listener;
      return { dispose: () => {} };
    },
  };
  const source = modelSource({ language: 'php', model } as never);
  const heard: unknown[][] = [];
  source.onChanges((...args) => {
    heard.push(args);
  });
  const fire = (flags: Partial<ContentEvent>): void => {
    report({ changes: [change], isEolChange: false, isFlush: false, ...flags });
  };
  return { fire, heard, source };
}

test("the source reads the model's own text, length, version and language", () => {
  const { source } = setup();
  assert.deepEqual(
    [source.getText(), source.getLength(), source.getVersion(), source.language],
    ['<?php\n', 6, 4, 'php']
  );
});

test('a change is sent with zero-based ranges and its length', () => {
  const { fire, heard } = setup();
  fire({});
  assert.deepEqual(heard, [
    [
      [
        {
          range: { start: { line: 1, character: 2 }, end: { line: 1, character: 4 } },
          rangeLength: 2,
          text: 'x',
        },
      ],
      false,
    ],
  ]);
});

test('a flush or a line-ending switch asks for the whole text', () => {
  const { fire, heard } = setup();
  fire({ isFlush: true });
  fire({ isEolChange: true });
  fire({});
  assert.deepEqual(
    heard.map(([, whole]) => whole),
    [true, true, false]
  );
});

test('content changes keep Monaco ranges as zero-based LSP ranges', () => {
  assert.deepEqual(
    toLspContentChange({
      range: { startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 5 },
      text: 'x',
    }),
    { range: { start: { line: 1, character: 2 }, end: { line: 1, character: 4 } }, text: 'x' }
  );
});
