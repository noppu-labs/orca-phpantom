import type { Language } from '../../../../src/protocol.ts';
import type { CommandRunner, monaco } from './monaco.ts';

/** The editor of one tab, as `editor.ts` builds it and the modules use it. */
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

export type { EditorContext };
