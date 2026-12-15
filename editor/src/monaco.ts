import { dirname } from 'monaco-editor/base/common/resources';
// oxlint-disable-next-line import/no-unassigned-import -- registers Monaco's editor features as it loads
import 'monaco-editor/features/register.all';
// Why: register.all brings only the viewport (range) semantic tokens feature in 0.57; PHPantom offers full only.
// oxlint-disable-next-line import/no-unassigned-import -- registers the full-document semantic tokens feature as it loads
import 'monaco-editor/editor/contrib/semanticTokens/browser/documentSemanticTokens';
// oxlint-disable-next-line import/no-unassigned-import -- registers the PHP language with Monaco as it loads
import 'monaco-editor/languages/definitions/php/register';
// oxlint-disable-next-line import/no-unassigned-import -- registers the HTML language with Monaco as it loads
import 'monaco-editor/languages/definitions/html/register';
// oxlint-disable-next-line import/no-unassigned-import -- registers the Twig language with Monaco as it loads
import 'monaco-editor/languages/definitions/twig/register';
// Monaco with only what this plugin uses: the editor, its features, PHP, HTML, Twig and Blade.
// oxlint-disable-next-line import/no-namespace, oxc/no-barrel-file, unicorn/prefer-export-from -- the module that imports monaco-editor for the editor: it registers Blade with the namespace and re-exports it whole as Monaco's API for the rest of editor/src
import * as monaco from 'monaco-editor/editor';
import { IEditorWorkerService } from 'monaco-editor/editor/common/services/editorWorker';
import { StandaloneServices } from 'monaco-editor/editor/standalone/browser/standaloneServices';
import { conf, language } from 'monaco-editor/languages/definitions/html/html';
import { ICommandService } from 'monaco-editor/platform/commands/common/commands';
import { ILabelService } from 'monaco-editor/platform/label/common/label';

import { isRecord } from '../../src/utils/json.ts';
import { bladeGrammar } from './blade.ts';
import { ModelLabels } from './labels.ts';

// Monaco's background worker sits beside the bundle in editor/dist.
globalThis.MonacoEnvironment = {
  // oxlint-disable-next-line unicorn/relative-url-style -- esbuild and Orca's editor check read this literal
  getWorker: () => new Worker(new URL('./editor.worker.js', import.meta.url), { type: 'module' }),
};

// Why here: Monaco takes a replacement service only before its first service is used, and setLanguageConfiguration below uses one.
const labels = new ModelLabels();
StandaloneServices.initialize({ [ILabelService.toString()]: labels });

/** Labels the model as the file it holds (its folder too, as the references list shows it); `null` forgets it. */
function nameModel(model: monaco.Uri, file: string | null): void {
  if (file === null) {
    labels.showAs([]);
    return;
  }
  const target = monaco.Uri.parse(file);
  labels.showAs([
    [model, target],
    [dirname(model), dirname(target)],
  ]);
}

monaco.languages.register({ aliases: ['Blade', 'blade'], extensions: ['.blade.php'], id: 'blade' });
const blade = bladeGrammar({ conf, language });
monaco.languages.setLanguageConfiguration('blade', blade.conf);
monaco.languages.setMonarchTokensProvider('blade', blade.language);

type CommandRunner = (id: string, ...args: unknown[]) => Promise<unknown>;
interface ServicesAccessor {
  get: (service: unknown) => unknown;
}
interface CommandService {
  executeCommand: CommandRunner;
}

// Monaco types the accessor it hands a command as `any`; these check the two members used.
const isAccessor = (value: unknown): value is ServicesAccessor =>
  isRecord(value) && typeof value.get === 'function';
const isCommandService = (value: unknown): value is CommandService =>
  isRecord(value) && typeof value.executeCommand === 'function';

/**
 * Runs Monaco commands by id with their arguments, as a click on a code lens does. Monaco's API runs
 * a command with one argument only (`editor.trigger`), and its command for a list of places takes four.
 * `accessor` is what a handler registered with `monaco.editor.registerCommand` is called with; it
 * works only until that handler returns, so call this first and run the commands when ready.
 */
function commandRunner(accessor: unknown): CommandRunner {
  const service = isAccessor(accessor) ? accessor.get(ICommandService) : undefined;
  if (!isCommandService(service)) throw new TypeError('Monaco gave no command service');
  return async (id, ...args) => service.executeCommand(id, ...args);
}

interface LineSpan {
  startLineNumber: number;
  endLineNumberExclusive: number;
}
interface LineChange {
  original: LineSpan;
  modified: LineSpan;
}
interface LineDiff {
  changes: LineChange[];
  quitEarly: boolean;
}
interface DiffWorker {
  computeDiff: (
    original: monaco.Uri,
    modified: monaco.Uri,
    options: object,
    algorithm: string,
    verify: boolean
  ) => Promise<LineDiff | null>;
}

/** How long Monaco's diff may run before it gives up and reports `quitEarly`. */
const DIFF_BUDGET_MS = 1000;

// Monaco ships its worker service without TypeScript declarations; this checks the one member used.
const isDiffWorker = (value: unknown): value is DiffWorker =>
  isRecord(value) && typeof value.computeDiff === 'function';

async function lineDiff(original: monaco.Uri, modified: monaco.Uri): Promise<LineDiff | null> {
  const worker: unknown = StandaloneServices.get(IEditorWorkerService);
  if (!isDiffWorker(worker)) throw new TypeError('Monaco gave no diff service');
  return worker.computeDiff(
    original,
    modified,
    { computeMoves: false, ignoreTrimWhitespace: false, maxComputationTimeMs: DIFF_BUDGET_MS },
    'advanced',
    false
  );
}
export { commandRunner, DIFF_BUDGET_MS, isDiffWorker, lineDiff, monaco, nameModel };
export type { CommandRunner, LineChange, LineDiff, LineSpan };
