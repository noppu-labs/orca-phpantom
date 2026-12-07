// What this client tells PHPantom it can do. Pull diagnostics are deliberately absent: with
// `textDocument.diagnostic` missing the server pushes `textDocument/publishDiagnostics` instead.
// `window.showDocument` is absent too: with it PHPantom 1.1.0 sends code lenses that run a command on the server, and without it ones that list their places, which the editor can show.

const SEMANTIC_TOKEN_TYPES = [
  'namespace',
  'class',
  'interface',
  'enum',
  'type',
  'typeParameter',
  'parameter',
  'variable',
  'property',
  'function',
  'method',
  'decorator',
  'enumMember',
  'keyword',
  'comment',
];

const SEMANTIC_TOKEN_MODIFIERS = [
  'declaration',
  'static',
  'readonly',
  'deprecated',
  'abstract',
  'definition',
  'defaultLibrary',
];

const CLIENT_CAPABILITIES = {
  general: { positionEncodings: ['utf-16'] },
  textDocument: {
    codeAction: {
      codeActionLiteralSupport: {
        codeActionKind: { valueSet: ['quickfix', 'refactor', 'source'] },
      },
      dataSupport: true,
      isPreferredSupport: true,
      resolveSupport: { properties: ['edit'] },
    },
    codeLens: {},
    completion: {
      completionItem: {
        deprecatedSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
        snippetSupport: true,
      },
      contextSupport: true,
    },
    definition: { linkSupport: false },
    documentHighlight: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    formatting: {},
    hover: { contentFormat: ['markdown', 'plaintext'] },
    inlayHint: { resolveSupport: { properties: ['tooltip'] } },
    publishDiagnostics: {
      relatedInformation: false,
      tagSupport: { valueSet: [1, 2] },
      versionSupport: false,
    },
    rangeFormatting: {},
    references: {},
    rename: { prepareSupport: true },
    semanticTokens: {
      formats: ['relative'],
      requests: { full: true },
      tokenModifiers: SEMANTIC_TOKEN_MODIFIERS,
      tokenTypes: SEMANTIC_TOKEN_TYPES,
    },
    signatureHelp: {
      signatureInformation: {
        documentationFormat: ['markdown', 'plaintext'],
        parameterInformation: { labelOffsetSupport: true },
      },
    },
    synchronization: { didSave: false, willSave: false },
  },
  window: { workDoneProgress: true },
  workspace: {
    applyEdit: false,
    // Why: PHPantom then sends a member's reference count from its cache, or a placeholder and a refresh once it is counted, instead of leaving each lens to a resolve request.
    codeLens: { refreshSupport: true },
    configuration: true,
    // Why: PHPantom then registers the files it wants to hear about (composer.json and composer.lock, PHP files, its config), and the worker watches the project for them.
    didChangeWatchedFiles: { dynamicRegistration: true, relativePatternSupport: false },
    inlayHint: { refreshSupport: true },
    semanticTokens: { refreshSupport: true },
    workspaceEdit: { documentChanges: true },
    workspaceFolders: true,
  },
};

/** Sent in initialize; tests/ship-set.test.ts keeps its version at the manifest's. */
const CLIENT_INFO = { name: 'orca-phpantom', version: '0.6.0' };

export { CLIENT_CAPABILITIES, CLIENT_INFO };
