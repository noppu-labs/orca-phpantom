// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.test.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  asksFor,
  codeLensList,
  codeLensWanted,
  completionDetails,
  completionItems,
  completionKindName,
  completionTriggers,
  diagnosticsTouching,
  fromLspRange,
  inlayHintsWanted,
  isCodeAction,
  isDiagnosticList,
  isHover,
  isSemanticTokensLegend,
  isSignatureHelp,
  isWorkspaceEdit,
  lensTargets,
  markdownValue,
  markerSeverity,
  normalizeLocations,
  outlineSymbols,
  renameRange,
  splitWorkspaceEdit,
  toDocumentSymbols,
  toLspPosition,
  toLspContentChange,
  toLspRange,
  toCodeAction,
  toCompletionLabel,
  toInlayHint,
  toMarkdown,
  toMarker,
  toSemanticTokens,
} from '../../../../../editor/src/modules/language/lsp/lsp-convert.ts';
import { MAX_OUTLINE_DEPTH } from '../../../../../src/constants/outline.ts';
import { cutOutline } from '../../../../../src/services/outline-cut.ts';

test('positions and ranges convert between 0-based LSP and 1-based Monaco, and back', () => {
  assert.deepEqual(toLspPosition({ lineNumber: 3, column: 5 }), { line: 2, character: 4 });
  const range = { start: { line: 0, character: 0 }, end: { line: 2, character: 7 } };
  assert.deepEqual(fromLspRange(range), {
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 3,
    endColumn: 8,
  });
  assert.deepEqual(toLspRange(fromLspRange(range)), range);
});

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

test('completionKindName covers the LSP kinds and falls back to Text', () => {
  assert.equal(completionKindName(3), 'Function');
  assert.equal(completionKindName(22), 'Struct');
  assert.equal(completionKindName(99), 'Text');
  assert.equal(completionKindName(undefined), 'Text');
});

test('toMarkdown accepts every hover shape', () => {
  assert.deepEqual(toMarkdown('plain'), ['plain']);
  assert.deepEqual(toMarkdown({ kind: 'markdown', value: '**x**' }), ['**x**']);
  assert.deepEqual(toMarkdown({ language: 'ts', value: 'let a' }), ['```ts\nlet a\n```']);
  assert.deepEqual(toMarkdown(['a', { language: 'rs', value: 'fn' }, '']), ['a', '```rs\nfn\n```']);
  assert.deepEqual(toMarkdown({ kind: 'plaintext', value: 'a_b *c*' }), [String.raw`a\_b \*c\*`]);
  assert.deepEqual(toMarkdown(null), []);
});

test('normalizeLocations handles a single location, a list and links', () => {
  const range = { start: { line: 0, character: 1 }, end: { line: 0, character: 4 } };
  assert.equal(normalizeLocations({ uri: 'file:///a', range }).length, 1);
  assert.equal(
    normalizeLocations([
      { uri: 'file:///a', range },
      { uri: 'file:///b', range },
    ]).length,
    2
  );
  assert.deepEqual(
    normalizeLocations([
      { targetUri: 'file:///c', targetRange: range, targetSelectionRange: range },
    ])[0].uri,
    'file:///c'
  );
  assert.deepEqual(normalizeLocations(null), []);
});

test('splitWorkspaceEdit separates this document from other files', () => {
  const edit = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  const split = splitWorkspaceEdit(
    {
      changes: { 'file:///a': [{ range: edit, newText: 'x' }] },
      documentChanges: [
        { textDocument: { uri: 'file:///b' }, edits: [{ range: edit, newText: 'y' }] },
      ],
    },
    'file:///a'
  );
  assert.equal(split.own.length, 1);
  assert.equal(split.own[0].text, 'x');
  assert.equal(split.otherFiles, 1);
  assert.deepEqual(splitWorkspaceEdit(null, 'file:///a'), { own: [], otherFiles: 0 });
});

test('toDocumentSymbols converts a tree and a flat list', () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 4, character: 1 } };
  const tree = toDocumentSymbols([
    { name: 'A', kind: 5, range, selectionRange: range, children: [{ name: 'm', kind: 6, range }] },
  ]) as { kind: number; children: { kind: number }[] }[];
  assert.equal(tree[0].kind, 4);
  assert.equal(tree[0].children[0].kind, 5);
  const flat = toDocumentSymbols([
    { name: 'f', kind: 12, location: { range }, containerName: 'mod' },
  ]) as { detail: string }[];
  assert.equal(flat[0].detail, 'mod');
  assert.deepEqual(toDocumentSymbols(null), []);
});

const outlineRange = { start: { line: 0, character: 0 }, end: { line: 4, character: 1 } };
const documentSymbol = (name: string, children?: unknown[]) => ({
  name,
  kind: 5,
  range: outlineRange,
  selectionRange: outlineRange,
  ...(children ? { children } : {}),
});

test('outlineSymbols takes a tree of document symbols and a flat list of symbol information', () => {
  const tree = [documentSymbol('A', [documentSymbol('m')])];
  assert.deepEqual(outlineSymbols(tree), tree);
  const flat = [{ name: 'f', kind: 12, location: { uri: 'file:///a', range: outlineRange } }];
  assert.deepEqual(outlineSymbols(flat), [
    { name: 'f', kind: 12, location: { range: outlineRange } },
  ]);
  assert.deepEqual(outlineSymbols([]), []);
});

test('outlineSymbols refuses what is not a list', () => {
  for (const value of [null, undefined, 'x', 3, {}, { name: 'A' }]) {
    assert.equal(outlineSymbols(value), null);
  }
});

test('outlineSymbols drops a malformed symbol with its children and keeps the rest', () => {
  const broken = [
    null,
    'x',
    { kind: 5, range: outlineRange, selectionRange: outlineRange },
    { name: 7, kind: 5, range: outlineRange, selectionRange: outlineRange },
    { name: 'k', kind: '5', range: outlineRange, selectionRange: outlineRange },
    { name: 'noRanges', kind: 5 },
    { name: 'half', kind: 5, range: outlineRange },
    { name: 'badRange', kind: 5, range: { start: 1, end: 2 }, selectionRange: outlineRange },
    { name: 'badLocation', kind: 5, location: {} },
    { ...documentSymbol('parent'), children: [{ name: 'bad' }] },
    { ...documentSymbol('badKids'), children: 'none' },
  ];
  const survivors = outlineSymbols([documentSymbol('first'), ...broken, documentSymbol('last')]);
  assert.deepEqual(
    survivors?.map((symbol) => symbol.name),
    ['first', 'parent', 'badKids', 'last']
  );
  assert.deepEqual(survivors?.[1].children, []);
  assert.equal(survivors?.[2].children, undefined);
});

test('outlineSymbols keeps only the fields it checked', () => {
  const [symbol] = outlineSymbols([
    { ...documentSymbol('A'), detail: 4, containerName: 'c', extra: { deep: true } },
  ]) ?? [{ name: '', kind: 0 }];
  assert.equal(symbol.detail, undefined);
  assert.equal(symbol.containerName, 'c');
  assert.equal('extra' in symbol, false);
});

test('outlineSymbols cuts a tree nested deeper than an outline can be, without recursing', () => {
  let deep: unknown = documentSymbol('leaf');
  for (let i = 0; i < 100_000; i += 1) deep = documentSymbol(`n${i}`, [deep]);
  const symbols = outlineSymbols([deep]);
  let depth = 0;
  for (let node = symbols?.[0]; node; node = node.children?.[0]) depth += 1;
  assert.equal(depth, MAX_OUTLINE_DEPTH);
  // What was cut is still valid to convert and to walk.
  assert.equal(toDocumentSymbols(symbols)[0].name, 'n99999');
});

test('outlineSymbols drops a symbol whose range has a negative, fractional or infinite position', () => {
  const at = (line: number) => ({ start: { line, character: 0 }, end: { line: 4, character: 1 } });
  const odd = [-3e8, 1.5, Number.NEGATIVE_INFINITY].flatMap((line) => [
    { name: `range ${line}`, kind: 5, range: at(line), selectionRange: outlineRange },
    { name: `location ${line}`, kind: 12, location: { range: at(line) } },
  ]);
  const survivors = outlineSymbols([...odd, documentSymbol('good')]);
  assert.deepEqual(
    survivors?.map((symbol) => symbol.name),
    ['good']
  );
});

test('outlineSymbols copies the ranges it keeps', () => {
  const answer = documentSymbol('A');
  const [symbol] = outlineSymbols([answer]) ?? [];
  assert.deepEqual(symbol?.range, outlineRange);
  assert.notEqual(symbol?.range, answer.range);
  assert.notEqual(symbol?.range?.start, answer.range.start);
  assert.notEqual(symbol?.selectionRange, answer.selectionRange);
});

test('an outline cut by the worker passes the editor check whole', () => {
  let chain: unknown = documentSymbol('leaf');
  for (let i = 0; i < MAX_OUTLINE_DEPTH + 4; i += 1) chain = documentSymbol(`n${i}`, [chain]);
  const unbounded = { bytes: Number.MAX_SAFE_INTEGER, objects: Number.MAX_SAFE_INTEGER };
  const { kept } = cutOutline([chain], { bytes: 0, objects: 0 }, unbounded);
  const symbols = outlineSymbols(kept);
  let depth = 0;
  for (let node = symbols?.[0]; node; node = node.children?.[0]) depth += 1;
  assert.equal(depth, MAX_OUTLINE_DEPTH);
  assert.deepEqual(symbols, kept);
});

test('markdownValue joins every part of the documentation and says nothing when there is none', () => {
  assert.deepEqual(markdownValue('plain'), { value: 'plain' });
  assert.deepEqual(markdownValue(['a', 'b']), { value: 'a\n\nb' });
  assert.equal(markdownValue(undefined), undefined);
  assert.equal(markdownValue(''), undefined);
});

// Why: a TypeScript server only says which import goes with a suggestion when asked to resolve it.
test('what a server resolves for a completion item is turned into what Monaco applies when it is picked', () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  const resolved = {
    detail: 'class Money',
    documentation: { kind: 'markdown', value: 'An amount.' },
    additionalTextEdits: [{ range, newText: "import { Money } from './money'\n" }],
  };
  assert.deepEqual(completionDetails(resolved), {
    detail: 'class Money',
    documentation: { value: 'An amount.' },
    additionalTextEdits: [
      {
        range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
        text: "import { Money } from './money'\n",
      },
    ],
  });
});

test('a resolved item that adds nothing adds nothing, so what the list already showed stays', () => {
  assert.deepEqual(completionDetails({}), {});
  assert.deepEqual(completionDetails({ additionalTextEdits: [], documentation: '' }), {});
  assert.deepEqual(completionDetails(null), {});
  assert.deepEqual(completionDetails(undefined), {});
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

test('completion labels carry PHPantom label details', () => {
  assert.deepEqual(
    toCompletionLabel({
      label: 'greet($who)',
      labelDetails: { detail: ': string', description: 'User' },
    }),
    { label: 'greet($who)', detail: ': string', description: 'User' }
  );
  assert.equal(toCompletionLabel({ label: 'name' }), 'name');
});
test('inlay hints move to one-based positions and keep their kind', () => {
  assert.deepEqual(
    toInlayHint({
      position: { line: 12, character: 28 },
      label: 'who:',
      kind: 2,
      tooltip: 'string $who',
      paddingRight: true,
    }),
    {
      label: 'who:',
      position: { lineNumber: 13, column: 29 },
      kind: 2,
      tooltip: 'string $who',
      paddingRight: true,
    }
  );
});
test('semantic tokens become a Uint32Array', () => {
  assert.deepEqual([...toSemanticTokens({ data: [3, 21, 2, 6, 32] })!.data], [3, 21, 2, 6, 32]);
  assert.equal(toSemanticTokens(null), null);
});

// Why: PHPantom 1.1.0 hints Blade's compiled view (`value:` after `{{`, `args:` in directives), not the code.
test('inlay hints are asked for in PHP only, and only when the server offers them', () => {
  assert.equal(inlayHintsWanted('php', { inlayHintProvider: true }), true);
  assert.equal(inlayHintsWanted('blade', { inlayHintProvider: true }), false);
  assert.equal(inlayHintsWanted('twig', { inlayHintProvider: true }), false);
  assert.equal(inlayHintsWanted('php', {}), false);
});

const FEATURES = [
  'semanticTokens',
  'inlayHints',
  'codeLens',
  'documentSymbols',
  'signatureHelp',
  'formatting',
  'rename',
] as const;

// Why: PHPantom 1.1.0 answers null to each of these in a Twig file, and the semantic tokens provider treats null as an error.
test('Twig is asked for none of what PHPantom 1.1.0 leaves unanswered there', () => {
  for (const feature of FEATURES) {
    assert.equal(asksFor('twig', feature), false, feature);
    assert.equal(asksFor('php', feature), true, feature);
  }
});

test('Blade is still asked for everything but inlay hints and code lenses', () => {
  for (const feature of FEATURES) {
    assert.equal(
      asksFor('blade', feature),
      feature !== 'inlayHints' && feature !== 'codeLens',
      feature
    );
  }
});

// Why: PHPantom 1.1.0 offers no trigger for a Twig member or filter, and answers null in HTML text, so the two extra characters open nothing there.
test('Twig also asks for completion after a dot and a bar; PHP and Blade ask only where the server says', () => {
  const offered = ['$', '>', "'"];
  assert.deepEqual(completionTriggers('twig', offered), ['$', '>', "'", '.', '|']);
  assert.deepEqual(completionTriggers('twig', ['.', '$']), ['.', '$', '|']);
  assert.deepEqual(completionTriggers('twig', undefined), ['.', '|']);
  assert.deepEqual(completionTriggers('php', offered), offered);
  assert.deepEqual(completionTriggers('blade', offered), offered);
  assert.equal(completionTriggers('php', undefined), undefined);
});

const U = 'file:///w/app/A.php';
const M = 'inmemory://phpantom/d1.php';
const at = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to },
});

test('a data-only action needs resolve; a bare command is dropped', () => {
  assert.equal(
    toCodeAction(
      {
        title: 'Extract function',
        kind: 'refactor.extract',
        data: { action_kind: 'refactor.extractFunction' },
      },
      U,
      M
    )?.needsResolve,
    true
  );
  assert.equal(
    toCodeAction(
      { title: 'Run', command: { title: 'x', command: 'phpantom.navigateToPrototype' } },
      U,
      M
    ),
    null
  );
});

test('an action with edits to other files reports them', () => {
  const action = toCodeAction(
    {
      title: 'Implement interface',
      kind: 'quickfix',
      isPreferred: true,
      edit: {
        changes: {
          [U]: [{ range: at(2, 0, 0), newText: 'use B;\n' }],
          'file:///w/app/B.php': [{ range: at(0, 0, 0), newText: 'x' }],
        },
      },
    },
    U,
    M
  );
  assert.equal(action?.otherFiles, 1);
  assert.equal(action?.needsResolve, false);
  assert.equal(action?.isPreferred, true);
  assert.deepEqual(action?.edit, {
    edits: [
      {
        resource: M,
        textEdit: {
          range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 1 },
          text: 'use B;\n',
        },
        versionId: undefined,
      },
    ],
  });
});

test('a file create, rename or delete in an edit counts as another file', () => {
  const action = toCodeAction(
    {
      title: 'Move class',
      edit: { documentChanges: [{ kind: 'create', uri: 'file:///w/app/C.php' } as never] },
    },
    U,
    M
  );
  assert.equal(action?.otherFiles, 1);
  assert.deepEqual(action?.edit, { edits: [] });
});

test('code actions get back the diagnostics that touch the range, as the server sent them', () => {
  const near = { range: at(4, 2, 9), message: 'unused import', data: { id: 7 } };
  const far = { range: at(10, 0, 3), message: 'elsewhere' };
  const touching = { range: at(5, 0, 1), message: 'starts where the range ends' };
  assert.deepEqual(
    diagnosticsTouching([near, far, touching], {
      start: { line: 4, character: 9 },
      end: { line: 5, character: 0 },
    }),
    [near, touching]
  );
});

test('an action computed against a version carries it on every edit, so Monaco refuses it once the text moves', () => {
  const action = toCodeAction(
    {
      title: 'Alias',
      kind: 'refactor.rewrite',
      edit: { changes: { [U]: [{ range: at(6, 4, 4), newText: 'X' }] } },
    },
    U,
    M,
    12
  );
  assert.equal(action?.edit?.edits[0].versionId, 12);
});

// Odd answers: the guards branch as reading the fields directly would.
test('completionItems reads a list or a CompletionList, and throws on items that are not a list', () => {
  const item = { label: 'a' };
  assert.deepEqual(completionItems([item]), [item]);
  assert.deepEqual(completionItems({ isIncomplete: true, items: [item] }), [item]);
  for (const nothing of [null, undefined, true, 'abc', 3, {}, { items: null }]) {
    assert.deepEqual(completionItems(nothing), []);
  }
  for (const broken of [{ items: 'abc' }, { items: {} }, { items: 0 }]) {
    assert.throws(() => completionItems(broken), TypeError);
  }
  // The same objects, not copies: resolving sends the server back exactly what it sent.
  const list = [item];
  assert.equal(completionItems(list), list);
});

test('completionDetails of anything but an object is nothing', () => {
  for (const odd of [true, 'abc', 3, [], [{ detail: 'x' }]]) {
    assert.deepEqual(completionDetails(odd), {});
  }
});

test('renameRange takes the range, or the answer itself when it is a bare range', () => {
  const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };
  assert.equal(renameRange(range), range);
  assert.equal(renameRange({ range, placeholder: 'Foo' }), range);
  // A null range falls back to the answer itself, as `result.range ?? result` did.
  const bare = { range: null, ...range };
  assert.equal(renameRange(bare), bare);
  for (const broken of [true, 'abc', 3, [], {}, { start: null, end: range.end }, { range: 5 }]) {
    assert.throws(() => renameRange(broken), TypeError);
  }
});

test('normalizeLocations throws on a location that is not an object, as reading it did', () => {
  assert.throws(() => normalizeLocations([null]), TypeError);
  assert.throws(() => normalizeLocations('file:///a'), TypeError);
  assert.throws(() => normalizeLocations([[]]), TypeError);
  assert.deepEqual(normalizeLocations(undefined), []);
  assert.deepEqual(normalizeLocations(0), []);
});

test('semantic tokens need an object with a data list', () => {
  for (const odd of [true, 'abc', [], { data: 'abc' }, { data: null }]) {
    assert.equal(toSemanticTokens(odd), null);
  }
  // Each entry is converted as Uint32Array.from converts it, numbers or not.
  assert.deepEqual([...toSemanticTokens({ data: ['3', 'x'] })!.data], [3, 0]);
});

test('a semantic tokens legend needs to be an object', () => {
  assert.equal(isSemanticTokensLegend({ tokenModifiers: [], tokenTypes: [] }), true);
  assert.equal(isSemanticTokensLegend({ tokenTypes: [] }), true);
  for (const odd of [true, 'abc', [], null]) {
    assert.equal(isSemanticTokensLegend(odd), false);
  }
});

test('a diagnostics list is shown only when every entry is an object', () => {
  assert.equal(isDiagnosticList([]), true);
  assert.equal(isDiagnosticList([{ message: 'm' }]), true);
  assert.equal(isDiagnosticList([{ message: 'm' }, null]), false);
  assert.equal(isDiagnosticList([[]]), false);
});

test('object guards reject null, arrays and other values, as reading a field from them gave nothing', () => {
  for (const guard of [isCodeAction, isHover, isSignatureHelp, isWorkspaceEdit]) {
    for (const odd of [null, undefined, true, 'abc', 3, []]) {
      assert.equal(guard(odd), false);
    }
    assert.equal(guard({}), true);
  }
});

// Truthiness the condition rewrite keeps: each falsy value a field's type allows takes the branch an empty one took.
const origin = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

test('completionKindName falls back to Text for 0 and undefined', () => {
  assert.equal(completionKindName(0), 'Text');
  assert.equal(completionKindName(undefined), 'Text');
});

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

test('normalizeLocations takes any falsy answer as no locations, and throws on a truthy non-object', () => {
  for (const answer of [null, undefined, false, 0, '', Number.NaN]) {
    assert.deepEqual(normalizeLocations(answer), [], String(answer));
  }
  assert.throws(() => normalizeLocations(1), /not an object/u);
  assert.throws(() => normalizeLocations('x'), /not an object/u);
});

test('splitWorkspaceEdit keeps nothing for the document when its key is empty', () => {
  const edit = { range: origin, newText: 'x' };
  assert.deepEqual(splitWorkspaceEdit({ changes: { '': [edit] } }, ''), {
    otherFiles: 0,
    own: [],
  });
  assert.deepEqual(splitWorkspaceEdit({ changes: { 'file:///a.php': [] } }, 'file:///a.php'), {
    otherFiles: 0,
    own: [],
  });
});

test('toCodeAction leaves out an empty kind, a false or missing isPreferred and an empty or missing reason', () => {
  for (const extra of [
    {},
    { kind: '' },
    { isPreferred: false },
    { disabled: { reason: '' } },
    { kind: '', isPreferred: false, disabled: { reason: '' } },
  ]) {
    const action = toCodeAction({ title: 't', data: 1, ...extra }, 'file:///a.php', 'm');
    assert.deepEqual(
      action,
      { title: 't', needsResolve: true, otherFiles: 0 },
      JSON.stringify(extra)
    );
  }
  assert.deepEqual(
    toCodeAction(
      { title: 't', data: 1, kind: 'quickfix', isPreferred: true, disabled: { reason: 'r' } },
      'file:///a.php',
      'm'
    ),
    {
      title: 't',
      kind: 'quickfix',
      isPreferred: true,
      disabled: 'r',
      needsResolve: true,
      otherFiles: 0,
    }
  );
});

test('completionDetails leaves out an empty detail and an empty or missing list of extra edits', () => {
  assert.deepEqual(completionDetails({ detail: '' }), {});
  assert.deepEqual(completionDetails({ additionalTextEdits: [] }), {});
  assert.deepEqual(completionDetails({ detail: '', additionalTextEdits: [] }), {});
});

test('a completion label with empty or missing details is the bare label', () => {
  assert.equal(toCompletionLabel({ label: 'a' }), 'a');
  assert.equal(toCompletionLabel({ label: 'a', labelDetails: {} }), 'a');
  assert.equal(
    toCompletionLabel({ label: 'a', labelDetails: { detail: '', description: '' } }),
    'a'
  );
  assert.deepEqual(
    toCompletionLabel({ label: 'a', labelDetails: { detail: '', description: 'C' } }),
    {
      label: 'a',
      description: 'C',
    }
  );
  assert.deepEqual(
    toCompletionLabel({ label: 'a', labelDetails: { detail: '()', description: '' } }),
    {
      label: 'a',
      detail: '()',
    }
  );
});

test('an inlay hint leaves out padding that is false or missing', () => {
  const position = { line: 0, character: 0 };
  for (const extra of [{}, { paddingLeft: false, paddingRight: false }]) {
    const hint = toInlayHint({ position, label: 'x', ...extra });
    assert.equal('paddingLeft' in hint, false);
    assert.equal('paddingRight' in hint, false);
  }
  assert.deepEqual(toInlayHint({ position, label: 'x', paddingLeft: true, paddingRight: true }), {
    label: 'x',
    position: { column: 1, lineNumber: 1 },
    paddingLeft: true,
    paddingRight: true,
  });
});

test('semantic tokens leave out an empty or missing result id', () => {
  assert.equal('resultId' in (toSemanticTokens({ data: [], resultId: '' }) ?? {}), false);
  assert.equal('resultId' in (toSemanticTokens({ data: [] }) ?? {}), false);
  assert.equal(toSemanticTokens({ data: [], resultId: 'r' })?.resultId, 'r');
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

test('truthy non-boolean flags a server sends count as set', () => {
  assert.equal(
    toCodeAction({ title: 't', data: 1, isPreferred: 1 } as never, 'file:///a.php', 'm')
      ?.isPreferred,
    true
  );
  const hint = toInlayHint({
    position: { line: 0, character: 0 },
    label: 'x',
    paddingLeft: 1,
    paddingRight: 'yes',
  } as never);
  assert.equal(hint.paddingLeft, true);
  assert.equal(hint.paddingRight, true);
});

// Why: PHPantom 1.1.0 puts a "0 references" lens on a line of a Blade template's HTML.
test('code lenses are asked for in PHP only, and only when the server offers them', () => {
  assert.equal(codeLensWanted('php', { codeLensProvider: { resolveProvider: true } }), true);
  assert.equal(codeLensWanted('blade', { codeLensProvider: { resolveProvider: true } }), false);
  assert.equal(codeLensWanted('twig', { codeLensProvider: { resolveProvider: true } }), false);
  assert.equal(codeLensWanted('php', {}), false);
});

const show = (...args: unknown[]) => ({
  title: 'a lens',
  command: 'editor.action.showReferences',
  arguments: args,
});
const elsewhere = (file: string, line: number) => ({
  uri: `file:///w/app/${file}.php`,
  range: at(line, 4, 9),
});

test('a lens that counts places in this document leads to them from its own position', () => {
  assert.deepEqual(
    lensTargets(show(U, { line: 17, character: 20 }, [elsewhere('B', 3), elsewhere('C', 8)]), U),
    {
      anchor: { lineNumber: 18, column: 21 },
      locations: [
        { uri: 'file:///w/app/B.php', range: fromLspRange(at(3, 4, 9)) },
        { uri: 'file:///w/app/C.php', range: fromLspRange(at(8, 4, 9)) },
      ],
    }
  );
});

// PHPantom names the target as the command's document for a lens with one target (a test, a factory, a route).
test('a lens whose command starts in another file leads to that file, with no anchor of its own', () => {
  const target = elsewhere('InvitationFactory', 0);
  assert.deepEqual(lensTargets(show(target.uri, { line: 0, character: 0 }, [target]), U), {
    anchor: null,
    locations: [{ uri: target.uri, range: fromLspRange(target.range) }],
  });
  assert.deepEqual(lensTargets(show(target.uri, { line: 2, character: 6 }, []), U), {
    anchor: null,
    locations: [{ uri: target.uri, range: fromLspRange(at(2, 6, 6)) }],
  });
});

test('a lens with nowhere to go is text: no places, a placeholder, another command, or arguments that are not places', () => {
  assert.equal(lensTargets(show(U, { line: 1, character: 0 }, []), U), null);
  assert.equal(lensTargets({ title: '- references', command: '' }, U), null);
  assert.equal(
    lensTargets({ title: 'Run', command: 'phpantom.navigateToPrototype', arguments: [U, {}] }, U),
    null
  );
  assert.equal(lensTargets(show(), U), null);
  assert.equal(lensTargets(show(7, { line: 1, character: 0 }, []), U), null);
  assert.equal(lensTargets(show(U, { line: '1' }, [elsewhere('B', 3)]), U), null);
  assert.equal(lensTargets(show(U, { line: 1, character: 0 }, 'B'), U), null);
  assert.equal(lensTargets(show(U, { line: 1, character: 0 }, [7]), U), null);
});

test('the lenses of an answer are those with a line to sit on; an answer that is no list has none to show', () => {
  const lens = { range: at(3, 0, 0), data: { kind: 'phpReferences' } };
  assert.deepEqual(codeLensList([lens, null, { command: { title: 't', command: '' } }, 7]), [lens]);
  assert.deepEqual(codeLensList([]), []);
  assert.equal(codeLensList(null), null);
  assert.equal(codeLensList({ lenses: [] }), null);
});
