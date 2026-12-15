// Adapted from actus7/orca-autocomplete editor/src/monaco-modules.d.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// A script file on purpose (no top-level import or export), so this is a module declaration.
// Monaco ships no declarations for its language definitions; this one exports HTML's grammar.
declare module 'monaco-editor/languages/definitions/html/html' {
  import type { languages } from 'monaco-editor/editor';
  const conf: languages.LanguageConfiguration;
  const language: languages.IMonarchLanguage;
  export { conf, language };
}
// Monaco ships no declarations for its services either; this is the id its accessor gives the command service for.
// No export statement: a module declared this way exports what it declares.
declare module 'monaco-editor/platform/commands/common/commands' {
  const ICommandService: unknown;
}
// The id Monaco gives its label service, which names a URI wherever the editor shows one.
declare module 'monaco-editor/platform/label/common/label' {
  const ILabelService: { toString: () => string };
}
// The services of the standalone editor; `initialize` takes the ones that replace Monaco's own, and only before any service is used.
declare module 'monaco-editor/editor/standalone/browser/standaloneServices' {
  const StandaloneServices: {
    initialize: (overrides: Record<string, unknown>) => unknown;
    get: (service: unknown) => unknown;
  };
}
// Monaco's own parent of a URI, as its references list computes it.
declare module 'monaco-editor/base/common/resources' {
  import type { Uri } from 'monaco-editor/editor';
  const dirname: (resource: Uri) => Uri;
}

declare module 'monaco-editor/editor/common/services/editorWorker' {
  const IEditorWorkerService: unknown;
}

declare module '*.css';
