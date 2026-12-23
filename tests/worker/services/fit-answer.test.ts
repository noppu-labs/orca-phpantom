import { assert, test } from 'orca/testing';

import { MAX_OUTLINE_DEPTH } from '../../../src/constants/outline.ts';
import { fitAnswer } from '../../../src/services/fit-answer.ts';
import { ORCA_MAX_OBJECTS, orcaSize } from '../../../src/utils/size.ts';
import { at, openWhole, setup } from '../../helpers/worker.ts';

test('an answer that fits is passed on as it is', () => {
  const result = { contents: { kind: 'markdown', value: 'ok' } };
  const answer = fitAnswer('textDocument/hover', result);
  assert.ok('result' in answer);
  assert.equal(answer.result, result);
  assert.deepEqual(answer, { result });
});

test('a completion list that is too big is marked incomplete', () => {
  const result = {
    isIncomplete: false,
    items: Array.from({ length: 5000 }, (_, index) => ({
      label: `item${index}`,
      detail: 'x'.repeat(400),
    })),
  };
  const answer = fitAnswer('textDocument/completion', result);
  assert.ok('result' in answer);
  const cut = answer.result as {
    isIncomplete: boolean;
    items: { label: string }[];
  };
  assert.equal(cut.isIncomplete, true);
  assert.ok(cut.items.length > 1000 && cut.items.length < 5000);
  assert.equal(cut.items[0].label, 'item0');
});

test('an answer that cannot be cut is refused', () => {
  const result = 'x'.repeat(1024 * 1024);
  assert.deepEqual(fitAnswer('textDocument/formatting', result), { error: 'too_large' });
});

/** A worker with one PHP document open, and a way to send the fake server a request for it. */
async function oneOpenDocument(): Promise<(method: string, params?: object) => Promise<any>> {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  return async (method, params = {}) =>
    worker.request('phpantom.request', { docId: 'd1', session: status.session, method, params });
}

test('truncates an oversized completion list', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/completion',
    params: { position: at(0, 5) },
  });
  assert.ok(Buffer.byteLength(JSON.stringify(answer)) < 1024 * 1024);
  assert.ok(orcaSize(answer).bytes <= 1024 * 1024);
  assert.equal(answer.result.isIncomplete, true);
  assert.ok(answer.result.items.length > 1000 && answer.result.items.length < 5000);
  assert.equal(answer.result.items[0].label, 'item0');
});

test('cuts an oversized list of locations to what Orca accepts, and says how many were cut', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/references',
    params: { position: at(0, 5), context: { includeDeclaration: true } },
  });
  // Only 570 KB as JSON, but 24,000 objects: Orca would refuse it whole.
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.ok(answer.result.length > 1000 && answer.result.length < 6000);
  assert.equal(answer.truncated, 6000 - answer.result.length);
  assert.equal(answer.result[0].uri, 'file:///w/F0.php');
});

test('cuts an outline nested deeper than MAX_OUTLINE_DEPTH even when it is small', async () => {
  const request = await oneOpenDocument();
  const ask = async (chain: number) => request('textDocument/documentSymbol', { chain });
  // The chain has one symbol per level, so its depth is how many times `children` can be followed.
  const levels = (list: unknown): number => {
    let depth = 0;
    let level = list;
    while (Array.isArray(level) && level.length > 0) {
      depth += 1;
      const [first]: unknown[] = level;
      level =
        typeof first === 'object' && first !== null && 'children' in first ? first.children : [];
    }
    return depth;
  };
  const deep = await ask(MAX_OUTLINE_DEPTH + 8);
  assert.equal(levels(deep.result), MAX_OUTLINE_DEPTH);
  assert.equal(deep.truncated, 8);
  const shallow = await ask(MAX_OUTLINE_DEPTH);
  assert.equal(levels(shallow.result), MAX_OUTLINE_DEPTH);
  assert.equal(shallow.truncated, undefined);
});

test('cuts an outline that is one class with thousands of methods inside the class, keeping the class', async () => {
  const request = await oneOpenDocument();
  const answer = await request('textDocument/documentSymbol');
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.equal(answer.result.length, 1);
  assert.equal(answer.result[0].name, 'Big');
  const methods = answer.result[0].children;
  assert.ok(methods.length > 500 && methods.length < 6000);
  assert.equal(methods[0].name, 'm0');
  assert.equal(answer.truncated, 6000 - methods.length);
});

test('cuts an oversized list of code lenses to the leading ones Orca accepts', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/codeLens',
    params: {},
  });
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.ok(answer.result.length > 100 && answer.result.length < 2000);
  assert.equal(answer.truncated, 2000 - answer.result.length);
  assert.equal(answer.result[0].command.title, 'lens0');
});

test('cuts the places of a resolved code lens to what Orca accepts, keeps its title, and says how many were cut', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const lens = {
    range: { start: at(0, 0), end: at(0, 0) },
    data: { kind: 'phpReferences' },
  };
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'codeLens/resolve',
    params: lens,
  });
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  const [origin, position, places] = answer.result.command.arguments;
  assert.equal(answer.result.command.title, '6000 references');
  assert.deepEqual(answer.result.data, lens.data);
  assert.match(origin, /A\.php$/u);
  assert.deepEqual(position, at(1, 2));
  assert.ok(places.length > 1000 && places.length < 6000);
  assert.equal(answer.truncated, 6000 - places.length);
  assert.equal(places[0].uri, 'file:///w/F0.php');
});

test('cuts oversized semantic tokens at a whole token, keeping the leading colouring', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/semanticTokens/full',
    params: {},
  });
  assert.ok(!('error' in answer));
  const size = orcaSize(answer);
  assert.ok(size.objects <= ORCA_MAX_OBJECTS && size.bytes <= 1024 * 1024, JSON.stringify(size));
  assert.equal(answer.result.resultId, 'r1');
  const { length } = answer.result.data;
  assert.ok(length > 50_000 && length < 200_000);
  assert.equal(length % 5, 0);
  assert.deepEqual(answer.result.data.slice(0, 7), [0, 1, 2, 3, 4, 0, 1]);
});

test('an oversized edit is refused, never cut', async () => {
  const { worker } = await setup({ files: { 'a/A.php': '<?php // ok\n' } });
  const status = await openWhole(worker, {
    docId: 'd1',
    language: 'php',
    workspaceId: 'ws-a',
    text: '<?php // ok\n',
  });
  const answer = await worker.request('phpantom.request', {
    docId: 'd1',
    session: status.session,
    method: 'textDocument/formatting',
    params: { options: { tabSize: 4, insertSpaces: true } },
  });
  assert.deepEqual(answer, { error: 'too_large' });
});
