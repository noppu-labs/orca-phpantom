// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toCodeAction } from '../../../../../editor/src/modules/language/code-actions/convert.ts';
import {
  completionDetails,
  toCompletionLabel,
} from '../../../../../editor/src/modules/language/completion/convert.ts';
import {
  isDiagnosticList,
  markerSeverity,
  toMarker,
} from '../../../../../editor/src/modules/language/diagnostics/convert.ts';
import { toInlayHint } from '../../../../../editor/src/modules/language/inlay-hints/convert.ts';
import { toSemanticTokens } from '../../../../../editor/src/modules/language/semantic-tokens/convert.ts';

test('severity maps to Monaco markers and defaults to error', () => {
  assert.deepEqual(
    [1, 2, 3, 4, undefined].map((severity) => markerSeverity(severity)),
    [8, 4, 2, 1, 8]
  );
});

test('toMarker keeps the message, code, source and tags', () => {
  const marker = toMarker({
    range: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } },
    severity: 2,
    code: { value: 'E0308' },
    source: 'rustc',
    message: 'mismatched types',
    tags: [1],
  });
  assert.deepEqual(marker, {
    startLineNumber: 2,
    startColumn: 3,
    endLineNumber: 2,
    endColumn: 6,
    severity: 4,
    message: 'mismatched types',
    code: 'E0308',
    source: 'rustc',
    tags: [1],
  });
});

test('a diagnostics list is shown only when every entry is an object', () => {
  assert.equal(isDiagnosticList([]), true);
  assert.equal(isDiagnosticList([{ message: 'm' }]), true);
  assert.equal(isDiagnosticList([{ message: 'm' }, null]), false);
  assert.equal(isDiagnosticList([[]]), false);
});

const origin = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

test('severity: undefined, 0, NaN and 1 are errors', () => {
  for (const severity of [undefined, 0, Number.NaN, 1]) {
    assert.equal(markerSeverity(severity), 8, String(severity));
  }
});

test('toMarker leaves out an empty or missing source and an empty or missing tag list', () => {
  for (const extra of [{}, { source: '' }, { tags: [] }, { source: '', tags: [] }]) {
    const marker = toMarker({ range: origin, message: 'm', ...extra });
    assert.equal('source' in marker, false, JSON.stringify(extra));
    assert.equal('tags' in marker, false, JSON.stringify(extra));
  }
  assert.deepEqual(toMarker({ range: origin, message: 'm', source: 's', tags: [2] }).tags, [2]);
});

// A server may send null (or a truthy non-boolean) where LSP types a field as optional: each takes the branch its truthiness gave.
test('null fields a server sends are left out, as a missing one is', () => {
  const marker = toMarker({ range: origin, message: 'm', source: null, tags: null } as never);
  assert.equal('source' in marker, false);
  assert.equal('tags' in marker, false);
  assert.deepEqual(
    toCodeAction(
      { title: 't', data: 1, kind: null, isPreferred: null, disabled: { reason: null } } as never,
      'file:///a.php',
      'm'
    ),
    { title: 't', needsResolve: true, otherFiles: 0 }
  );
  assert.deepEqual(
    toCodeAction({ title: 't', data: 1, disabled: null } as never, 'file:///a.php', 'm'),
    { title: 't', needsResolve: true, otherFiles: 0 }
  );
  assert.deepEqual(completionDetails({ detail: null, additionalTextEdits: null }), {});
  assert.equal(
    toCompletionLabel({ label: 'a', labelDetails: { detail: null, description: null } } as never),
    'a'
  );
  assert.deepEqual(
    toCompletionLabel({ label: 'a', labelDetails: { detail: null, description: 'C' } } as never),
    { label: 'a', description: 'C' }
  );
  assert.deepEqual(
    toCompletionLabel({ label: 'a', labelDetails: { detail: '()', description: null } } as never),
    { label: 'a', detail: '()' }
  );
  const hint = toInlayHint({
    position: { line: 0, character: 0 },
    label: 'x',
    paddingLeft: null,
    paddingRight: null,
  } as never);
  assert.equal('paddingLeft' in hint, false);
  assert.equal('paddingRight' in hint, false);
  assert.equal('resultId' in (toSemanticTokens({ data: [], resultId: null }) ?? {}), false);
});
