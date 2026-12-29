import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseCodeAction,
  parseCodeActions,
  toCodeAction,
} from '../../editor/src/modules/language/code-actions/convert.ts';
import {
  lensTargets,
  parseCodeLens,
  parseCodeLenses,
} from '../../editor/src/modules/language/code-lenses/convert.ts';
import {
  completionDetails,
  completionRange,
  parseCompletion,
  parseCompletionDetails,
  toCompletionLabel,
} from '../../editor/src/modules/language/completion/convert.ts';
import {
  parseDiagnostics,
  toMarker,
} from '../../editor/src/modules/language/diagnostics/convert.ts';
import { parseHover } from '../../editor/src/modules/language/hover/convert.ts';
import {
  parseInlayHints,
  toInlayHint,
} from '../../editor/src/modules/language/inlay-hints/convert.ts';
import { toMarkdown } from '../../editor/src/modules/language/lsp/markdown.ts';
import { parseLocations } from '../../editor/src/modules/language/lsp/places.ts';
import { fromLspRange } from '../../editor/src/modules/language/lsp/positions.ts';
import { outlineSymbols } from '../../editor/src/modules/language/lsp/symbols.ts';
import { isTextEditList, toMonacoEdit } from '../../editor/src/modules/language/lsp/text-edits.ts';
import {
  parseWorkspaceEdit,
  splitWorkspaceEdit,
} from '../../editor/src/modules/language/lsp/workspace-edit.ts';
import { toDocumentSymbols } from '../../editor/src/modules/language/outline/convert.ts';
import { parsePrepareRename } from '../../editor/src/modules/language/rename/convert.ts';
import {
  parseLegend,
  parseSemanticTokens,
  toSemanticTokens,
} from '../../editor/src/modules/language/semantic-tokens/convert.ts';
import {
  parseSignatureHelp,
  toSignatureHelp,
} from '../../editor/src/modules/language/signature-help/convert.ts';
import { fc } from './setup.ts';

const DOCUMENT = 'file:///w/A.php';
const range = { end: { character: 4, line: 1 }, start: { character: 0, line: 1 } };
const edits = [{ newText: 'x', range }];
const markup = { kind: 'plaintext', value: 'a *b*' };
const workspaceEdit = {
  changes: { [DOCUMENT]: edits },
  documentChanges: [{ edits, textDocument: { uri: DOCUMENT } }, { kind: 'create' }],
};
const action = {
  data: 1,
  disabled: { reason: 'r' },
  edit: workspaceEdit,
  kind: 'quickfix',
  title: 't',
};
const command = {
  arguments: [DOCUMENT, range.start, [{ range, uri: DOCUMENT }]],
  command: 'editor.action.showReferences',
  title: '1 reference',
};
const item = {
  additionalTextEdits: edits,
  commitCharacters: ['.'],
  detail: 'd',
  documentation: markup,
  filterText: 'f',
  insertText: 'l()',
  insertTextFormat: 2,
  kind: 7,
  label: 'l',
  labelDetails: { description: 'd', detail: '()' },
  sortText: '0',
  tags: [1],
  textEdit: { newText: 'x', range },
};
const insertOrReplace = { insert: range, newText: 'x', range: null, replace: range };

interface Answer {
  /** Checks the answer and converts what the check let through, as the provider does. Null when it is refused whole; a list reads as what is left of it. */
  read: (value: unknown) => unknown;
  /** A well-formed answer: a read keeps every entry of it. */
  sample: unknown;
}

const reading =
  <Parsed>(parse: (value: unknown) => Parsed | null, convert: (parsed: Parsed) => unknown) =>
  (value: unknown): unknown => {
    const parsed = parse(value);
    return parsed === null ? null : convert(parsed);
  };

const suggestions = ({ items }: NonNullable<ReturnType<typeof parseCompletion>>): unknown[] =>
  items.map((each) => [
    toCompletionLabel(each),
    completionDetails(each),
    each.textEdit && completionRange(each.textEdit),
  ]);

const ANSWERS: Record<string, Answer> = {
  'code action': {
    read: reading(parseCodeAction, (parsed) => toCodeAction(parsed, DOCUMENT, 'm')),
    sample: action,
  },
  'code actions': {
    read: reading(parseCodeActions, (parsed) =>
      parsed.map((each) => toCodeAction(each, DOCUMENT, 'm'))
    ),
    sample: [action],
  },
  'code lens': {
    read: reading(parseCodeLens, (lens) => lens.command && lensTargets(lens.command, DOCUMENT)),
    sample: { command, range },
  },
  'code lenses': {
    read: reading(parseCodeLenses, (parsed) => parsed.map((lens) => fromLspRange(lens.range))),
    sample: [{ command, range }],
  },
  'completion': {
    read: reading(parseCompletion, suggestions),
    sample: [item, { ...item, textEdit: insertOrReplace }],
  },
  'completion list': {
    read: reading(parseCompletion, suggestions),
    sample: { isIncomplete: true, items: [item] },
  },
  'completion details': {
    read: reading(parseCompletionDetails, completionDetails),
    sample: item,
  },
  'diagnostics': {
    read: (value) =>
      parseDiagnostics(Array.isArray(value) ? value : [value]).map((each) => toMarker(each)),
    sample: [
      { code: 'unused_variable', message: 'm', range, severity: 1, source: 's', tags: [1] },
      { code: { value: 1 }, message: 'm', range },
    ],
  },
  'hover': {
    read: reading(parseHover, (hover) => [
      toMarkdown(hover.contents),
      hover.range && fromLspRange(hover.range),
    ]),
    sample: { contents: ['a', { language: 'php', value: 'b' }], range },
  },
  'inlay hints': {
    read: reading(parseInlayHints, (parsed) => parsed.map((hint) => toInlayHint(hint))),
    sample: [
      { kind: 1, label: [{ tooltip: markup, value: 'x' }], position: range.start, tooltip: 't' },
    ],
  },
  'legend': {
    read: parseLegend,
    sample: { tokenModifiers: ['static'], tokenTypes: ['class'] },
  },
  'locations': {
    read: parseLocations,
    sample: [
      { range, uri: DOCUMENT },
      { targetRange: range, targetSelectionRange: range, targetUri: DOCUMENT },
    ],
  },
  'outline': {
    read: reading(outlineSymbols, toDocumentSymbols),
    sample: [
      {
        children: [{ kind: 6, location: { range }, name: 'm' }],
        kind: 5,
        name: 'A',
        range,
        selectionRange: range,
      },
    ],
  },
  'prepared rename': {
    read: reading(parsePrepareRename, (parsed) =>
      parsed === 'default' ? parsed : fromLspRange(parsed.range)
    ),
    sample: { placeholder: 'x', range },
  },
  'semantic tokens': {
    read: reading(parseSemanticTokens, toSemanticTokens),
    sample: { data: [0, 1, 2, 3, 4], resultId: 'r' },
  },
  'signature help': {
    read: reading(parseSignatureHelp, toSignatureHelp),
    sample: {
      activeParameter: 0,
      activeSignature: 0,
      signatures: [
        {
          activeParameter: 0,
          documentation: markup,
          label: 'f($a)',
          parameters: [{ documentation: 'd', label: [2, 4] }, { label: '$b' }],
        },
      ],
    },
  },
  'text edits': {
    read: (value) => (isTextEditList(value) ? value.map((edit) => toMonacoEdit(edit)) : null),
    sample: edits,
  },
  'workspace edit': {
    read: reading(parseWorkspaceEdit, (parsed) => splitWorkspaceEdit(parsed, DOCUMENT)),
    sample: workspaceEdit,
  },
};

const isContainer = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The way to every field and entry inside `value`, at any depth. */
const waysInto = (value: unknown): string[][] =>
  isContainer(value)
    ? Object.entries(value).flatMap(([key, inner]) => [
        [key],
        ...waysInto(inner).map((way) => [key, ...way]),
      ])
    : [];

/** A copy of `value` with what `way` leads to replaced. */
function replaced(value: unknown, [key, ...rest]: string[], by: unknown): unknown {
  if (key === undefined || !isContainer(value)) return by;
  const copy = structuredClone(value);
  copy[key] = replaced(copy[key], rest, by);
  return copy;
}

for (const [name, { read, sample }] of Object.entries(ANSWERS)) {
  test(`reading ${name} never throws, whatever JSON the server sends`, async () => {
    // Without this, an entry its own check refuses would leave the conversions untried.
    const converted = read(sample);
    if (Array.isArray(sample)) assert.equal((converted as unknown[]).length, sample.length);
    else assert.ok(Array.isArray(converted) ? converted.length > 0 : isContainer(converted));
    await fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        read(value);
        read([value]);
      })
    );
    await fc.assert(
      fc.property(fc.constantFrom(...waysInto(sample)), fc.jsonValue(), (way, value) => {
        read(replaced(sample, way, value));
      })
    );
  });
}
