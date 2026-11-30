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
