// Adapted from actus7/orca-autocomplete editor/src/main.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Monaco in Orca's frame, bound to the open file through Orca's document session, in Orca's theme and font.

import type { Language } from '../../src/protocol.ts';
import { pageLanguage } from '../../src/utils/language.ts';
import { modelView } from './modules/document/model-view.ts';
import { bindDocument, flushWhenHidden } from './modules/document/sync.ts';
import { commandRunner, monaco, nameModel, type CommandRunner } from './platform/monaco/monaco.ts';
import { showNote } from './platform/monaco/notes.ts';
import {
  defineThemes,
  styleContainer,
  THEME_NAME,
  typographyOptions,
} from './platform/monaco/theme.ts';

interface EditorContext {
  monaco: typeof monaco;
  editor: monaco.editor.IStandaloneCodeEditor;
  model: monaco.editor.ITextModel;
  docId: string;
  language: Language;
  /** Runs Monaco commands that take several arguments; see `commandRunner` in monaco.ts. */
  commandRunner: (accessor: unknown) => CommandRunner;
  /** Shows the model under the name of the file it holds, a `file:` URI; `null` forgets it. */
  nameModel: (file: string | null) => void;
}

const CONFLICT_NOTE =
  'An outside change overlapped your unsaved edits. Both versions are in the file between <<<<<<< and >>>>>>> markers.';

/** What Orca sets on its own file editor (MonacoEditor.tsx in the Orca repository). */
const NATIVE_OPTIONS = {
  automaticLayout: true,
  cursorSmoothCaretAnimation: 'off' as const,
  dropIntoEditor: { enabled: false },
  find: {
    addExtraSpaceOnTop: false,
    autoFindInSelection: 'never' as const,
    seedSearchStringFromSelection: 'selection' as const,
  },
  lineNumbers: 'on' as const,
  padding: { top: 0 },
  renderLineHighlight: 'line' as const,
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  tabSize: 2,
};

const themeName = (): string =>
  document.documentElement.classList.contains('dark') ? THEME_NAME.dark : THEME_NAME.light;

async function startEditor(): Promise<EditorContext> {
  const root = document.querySelector<HTMLElement>('#root');
  if (!root) {
    throw new Error('the page has no #root element');
  }
  // oxlint-disable-next-line eslint/no-underscore-dangle -- the entry pages (editor/pages/*.html) set this global before the bundle loads
  const language = pageLanguage(globalThis.__PHPANTOM_LANGUAGE__);
  const docId = crypto.randomUUID();
  const model = monaco.editor.createModel(
    '',
    language,
    monaco.Uri.parse(`inmemory://phpantom/${docId}.${language}`)
  );

  // Set once the editor exists, so an outside write's undo step restores the person's selection.
  let created: monaco.editor.IStandaloneCodeEditor | null = null;
  const view = modelView({
    getEol: () => (model.getEOL() === '\r\n' ? '\r\n' : '\n'),
    getText: () => model.getValue(),
    onDidChangeContent: (listener) => model.onDidChangeContent(listener),
    pushStackElement: () => {
      model.pushStackElement();
    },
    replace(start, end, text) {
      const range = monaco.Range.fromPositions(
        model.getPositionAt(start),
        model.getPositionAt(end)
      );
      // Why: an edit operation, not setValue, so the person's cursor and undo history survive.
      model.pushEditOperations(created?.getSelections() ?? null, [{ range, text }], () => null);
    },
    setEol: (eol) => {
      model.pushEOL(
        eol === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF
      );
    },
    // Why setValue for the first text: it starts the undo history, so Cmd+Z never empties the file.
    setText: (text) => {
      model.setValue(text);
    },
  });
  const doc = await bindDocument(view, {
    onConflicts: () => {
      showNote('warning', CONFLICT_NOTE, 'conflict');
    },
  });
  view.load(doc.initial);
  flushWhenHidden(doc.flush, globalThis, document);

  defineThemes(monaco);
  styleContainer(root);
  const typography = await orca.host.call('editor.readTypography', {}).catch((error: unknown) => {
    // oxlint-disable-next-line eslint/no-console -- the editor carries on with Monaco's default typography: Orca copies a frame's console warnings into orca plugin logs
    console.warn('editor.readTypography failed; using Monaco defaults', error);
    return null;
  });
  const editor = monaco.editor.create(root, {
    model,
    'readOnly': doc.readOnly,
    'semanticHighlighting.enabled': true,
    'theme': themeName(),
    ...NATIVE_OPTIONS,
    'fixedOverflowWidgets': true,
    'quickSuggestions': true,
    ...(typography ? typographyOptions(typography) : {}),
  });
  created = editor;
  orca.on('editor.typography.changed', (next) => {
    editor.updateOptions(typographyOptions(next));
  });
  // Orca has already switched the `--orca-*` variables and the `dark` class when this fires.
  orca.on('theme', () => {
    defineThemes(monaco);
    monaco.editor.setTheme(themeName());
  });
  editor.focus();
  const nameDocument = (file: string | null): void => {
    nameModel(model.uri, file);
  };
  return { commandRunner, docId, editor, language, model, monaco, nameModel: nameDocument };
}

export { startEditor };
export type { EditorContext };
