# orca-phpantom

Orca plugin that opens PHP files, Blade and Twig templates and Drupal's PHP files (`.module`, `.theme` and the rest) in a Monaco editor backed by the PHPantom language server. A trusted worker (`src/`) finds which file on disk each tab holds, runs one `phpantom_lsp --stdio` per Composer root, and relays LSP traffic between it and the editor frames (`editor/src/`, bundled into `editor/dist/`). It finds PHPantom on `PATH` or downloads the pinned 1.1.0 release, checked against its SHA-256. Orca installs the plugin from this repository's files, with no build step and no `node_modules`.

## Commands

```sh
npm install
orca plugin types .     # writes .orca/types; tsconfig.json extends it, so run it before typecheck
npm test                # orca plugin test . (tests/**/*.test.ts)
npm run test:property   # fast-check properties in tests/property/, under node --test
npm run fuzz            # the same properties, FC_NUM_RUNS times each (default 1000)
npm run typecheck       # tsc -p . over src/, editor/src/, tests/ and scripts/
npm run build           # bundles editor/src and Monaco into editor/dist with esbuild, copies the grammars into syntaxes/tm-grammars
npm run lint            # oxlint, all five categories, type-aware
npm run fmt             # oxfmt, rewrites files in place
npm run fmt:check       # oxfmt --check, what CI runs
orca plugin validate . && orca plugin check .
```

Node 24.3 or newer runs `scripts/build-editor.ts` directly. `@types/node` stays on 24.x, the Node that Orca runs plugins on, and Dependabot ignores its major bumps. Lint is type-aware through `oxlint-tsgolint`; type checking stays with `tsc`. Fix a finding rather than silence it. When a rule can't apply to one line, use `// oxlint-disable-next-line <plugin>/<rule> -- <reason>`. Turning a rule off is a change to `.oxlintrc.json`.

## Layout

```
orca-plugin.json               # manifest: main src/main.ts, the php, blade and twig editors, the Blade syntax and its helpers, settings, commands, status bar item, listing images
src/
├── main.ts                    # worker entry: createWorker builds the services and controllers; activate registers the phpantom.* handlers, commands and the settings listener
├── protocol.ts                # the editor <-> worker requests and events (declare module 'orca'), types only
├── controllers/
│   ├── commands.ts            # CommandsController: status, restart
│   ├── documents.ts           # DocumentsController: open, change, close, ping
│   ├── git.ts                 # GitController: gitBaseline, gitBlame
│   ├── lsp-requests.ts        # LspRequestsController: request
│   └── navigation.ts          # NavigationController: navigate, peek
├── services/
│   ├── binary/
│   │   ├── release.ts         # PHPANTOM_VERSION, the six pinned assets and their SHA-256, the download URL
│   │   ├── resolve.ts         # lookup order (setting, PATH, well-known dirs, cache, download) and the cache folder
│   │   ├── find.ts            # findExecutable, wellKnownDirs, readVersion (runs --version), atLeast
│   │   ├── download.ts        # downloadVerified: fetch and check the SHA-256
│   │   ├── extract.ts         # extractSingleFile: one member from a tar.gz or zip, in memory
│   │   ├── colour.ts          # writes the global .phpantom.toml for full colouring after a download
│   │   └── provider.ts        # BinaryProvider: the binary lookup, its failure cache and download state
│   ├── documents/
│   │   ├── attached-document.ts # AttachedDocument: a document's mirror, version, resync rules, text sends and requests to PHPantom
│   │   ├── attachments.ts     # Attachments: opening in chunks and lanes, close, detach and expire
│   │   ├── editor-posts.ts    # EditorPosts: every post to an editor, sole owner of the outbox
│   │   ├── lanes.ts           # DocumentLanes: one promise chain per document
│   │   ├── leases.ts          # Leases: the sweep timer and releasing quiet documents
│   │   ├── registry.ts        # DocumentRegistry: attached documents, the session and leases
│   │   └── server-events.ts   # serverEvents: the document half of a server's events
│   ├── locate/
│   │   ├── document-locator.ts # DocumentLocator: finds the file and workspace, remembers paths
│   │   ├── locate.ts          # locateFile: the file on disk whose text is the document's, exact or by shared lines
│   │   └── workspaces.ts      # isLocal, resolveFocused, composerRoot, workspaceFor
│   ├── lsp/
│   │   ├── open-files.ts      # OpenFiles, SharedFile, sendChange, sendFull: PHPantom's open files
│   │   ├── server-pool.ts     # ServerPool, PoolEntry, ServerEventSink: one server per composer root, idling, restarts
│   │   ├── server.ts          # PhpantomServer: one child process, initialize, server requests and notifications, stop
│   │   ├── jsonrpc.ts         # RpcConnection: Content-Length framing, requests, cancellation
│   │   ├── capabilities.ts    # CLIENT_CAPABILITIES sent in initialize
│   │   ├── mirror.ts          # DocumentMirror: the worker's copy of a document, applies LSP changes
│   │   ├── file-watch.ts      # FileWatch: sends PHPantom the file changes its registered watchers match; reports composer.json once vendor/composer settles
│   │   ├── tree-watch.ts      # watchTree: one native recursive watch on macOS and Windows, a watch per followed folder elsewhere
│   │   ├── known-files.ts     # listFiles and takeUnder: the files under a folder, so a moved folder is reported file by file
│   │   └── rpc-error.ts       # RpcError
│   ├── document-git.ts        # DocumentGit: the baseline and the blame of an attached document
│   ├── fit-answer.ts          # fitAnswer, fitsAnswer: answers cut to Orca's limits
│   ├── git-baseline.ts        # gitBaseline: the HEAD blob for a document, Git hardened against repository config
│   ├── git-blame.ts           # gitBlame: the live text blamed against HEAD, filter drivers and textconv kept from running
│   ├── git-executable.ts      # findGit, gitCandidates: finds Git in absolute folders
│   ├── git-head.ts            # gitName and treeEntry: the name Git stores for a file, and what a tree holds at it
│   ├── git-locator.ts         # GitLocator: the memoised Git lookup
│   ├── git-run.ts             # runGit and gitEnv: Git with the hardening flags, no shell, a timeout and an output cap
│   ├── host.ts                # WorkerHost: the Orca methods the worker and services take
│   ├── lifecycle.ts           # Lifecycle: restart and dispose in order
│   ├── navigator.ts           # Navigator: opens a file in an Orca tab and shows the range asked for
│   ├── outbox.ts              # keyed, rate-limited posts to editor frames within Orca's limits
│   ├── outline-cut.ts         # cutOutline: an outline too big or too deep for Orca cut to its leading symbols in the order PHPantom lists them, parents kept; countSymbols, outlineDepth
│   ├── peek-files.ts          # readPeekFiles: reads regular files up to 600 KiB
│   ├── reveals.ts             # PendingReveals: target ranges waiting for the tab that opens them
│   ├── status-reporter.ts     # StatusReporter: throttled status bar updates
│   ├── status-summary.ts      # StatusSummary: what the status command says
│   └── status.ts              # aggregate and renderStatus for the status bar item
├── utils/                     # pure, also imported by the editor bundle
│   ├── errors.ts              # messageOf: an error's message, else its text
│   ├── json.ts                # isRecord, isTruthy
│   ├── language.ts            # languageOfName: a file's language by its name, for the locator and peek previews; pageLanguage
│   ├── size.ts                # orcaSize: a value measured the way Orca measures it; fitsIn, leadingThatFit
│   └── uri.ts                 # uriKey, sameUri, isFileUri
└── constants/                 # no imports; the editor bundle reads them, the build script reads units.ts
    ├── blame.ts               # NOT_COMMITTED and STALE_VERSION: the sentinels in a gitBlame answer
    ├── characters.ts          # line-ending and surrogate code units
    ├── languages.ts           # PHP_EXTENSIONS, BLADE_SUFFIX, TWIG_SUFFIX: the file names each language claims
    ├── orca-measure.ts        # the bytes Orca counts per number, array and slot
    ├── outline.ts             # MAX_OUTLINE_DEPTH: the outline levels the worker sends and the editor reads
    ├── peek.ts                # PEEK_MAX_FILES: the files one peek reads
    └── units.ts               # BYTES_PER_KIB, MS_PER_SECOND, MS_PER_MINUTE
editor/
├── pages/
│   ├── blade.html             # the blade editor entry: sets the language, loads dist/main.js
│   ├── php.html               # the php editor entry, the same page for PHP
│   └── twig.html              # the twig editor entry, the same page for Twig
├── src/
│   ├── main.ts                # bundle entry: startEditor, then attachLanguageServer
│   ├── editor.ts              # Monaco in the frame, bound to Orca's document session, theme and font
│   ├── attach.ts              # connects the Monaco model to the bridge: markers, reveals, notes, providers, gutter, author rows
│   ├── modules/
│   │   ├── bridge/
│   │   │   ├── blame-refused.ts    # BlameRefusedError: the bridge's own refusal of a blame, asked again on the next tick
│   │   │   ├── bridge.ts           # LspBridge: attach in chunks, stream changes, forward requests, re-attach, pings
│   │   │   ├── split.ts            # chunkText and splitChanges under Orca's 64 KiB request limit
│   │   │   └── pacer.ts            # Pacer: this tab's share of Orca's 120 frame calls per 10 s
│   │   ├── document/
│   │   │   ├── sync.ts             # bindDocument: Monaco <-> Orca document session; flushWhenHidden
│   │   │   ├── model-source.ts     # modelSource: the Monaco model as the bridge reads it, its changes as LSP changes
│   │   │   ├── model-view.ts       # applies Orca's outside writes to the Monaco model
│   │   │   ├── merge.ts            # mergeText: three-way line merge for an outside write over local edits
│   │   │   ├── align.ts            # alignToBase: which base line each line of an edited copy comes from, by edit distance
│   │   │   ├── edits.ts            # smallestEdit between two texts
│   │   │   └── vendor/diff3.mjs    # copy of node-diff3 3.2.1, typed by diff3.d.mts (see THIRD_PARTY_NOTICES.md)
│   │   ├── git/
│   │   │   ├── author-rows.ts      # authorRows, rowLabel, rowTooltip, AuthorState: the author rows from the outline and the blame, at most one per declaration line
│   │   │   ├── author-lens.ts      # installAuthorLens: the author rows as view zones above the code lenses (PHP only)
│   │   │   ├── author-lens.css     # the author rows' lens colour and icon
│   │   │   ├── author-setting.ts   # watchAuthorLens: the authorLens and authorLensMode settings as the frame follows them
│   │   │   ├── git-gutter.ts       # installGitGutter: change marks in the margin from Monaco's diff against HEAD
│   │   │   └── git-gutter.css      # the margin marks' colours and shapes
│   │   └── language/
│   │       ├── register.ts         # registerLanguageFeatures: registers every feature but diagnostics, each on its own, and builds what several share
│   │       ├── lsp/                # what several features read, send or are given; pure, except feature.ts and shared.ts
│   │       │   ├── feature.ts      # FeatureContext: the model, the bridge, the capabilities and requests that end when Monaco cancels them
│   │       │   ├── shared.ts       # cancellation, disposal, reading capabilities
│   │       │   ├── checks.ts       # the checks every parse is made of: isAbsent, optional, isListOf, isString, hasText, isNumber, isWhole
│   │       │   ├── positions.ts    # LSP <-> Monaco positions and ranges, the checks on them; Place
│   │       │   ├── text-edits.ts   # isTextEditList and toMonacoEdit: LSP text edits checked, and in Monaco's shape
│   │       │   ├── workspace-edit.ts # parseWorkspaceEdit, all or nothing; splitWorkspaceEdit: the edits to the open document, and how many other files an edit reaches
│   │       │   ├── markdown.ts     # hover and documentation text of any LSP shape as Markdown
│   │       │   ├── symbols.ts      # outlineSymbols: the outline checked and copied, for the outline and the author rows
│   │       │   ├── places.ts       # parseLocations, mapLocations, isLspLocation: the places an answer leads to, and the note for a cut list
│   │       │   └── not-asked.ts    # asksFor: what the editor leaves unasked in Blade and Twig
│   │       ├── completion/         # suggestions, their labels, kinds and trigger characters
│   │       ├── hover/
│   │       ├── signature-help/
│   │       ├── semantic-tokens/    # semantic colouring and its legend
│   │       ├── inlay-hints/
│   │       ├── formatting/         # a document or a range; provider.ts only
│   │       ├── rename/             # within this file only
│   │       ├── code-actions/       # quick fixes and refactorings
│   │       ├── diagnostics/        # PHPantom's diagnostics as Monaco markers; shown from attach.ts, before attaching
│   │       ├── code-lenses/        # a lens that lists places as a link, any other as text
│   │       │   └── setting.ts      # watchCodeLenses: the codeLenses setting as the frame follows it
│   │       ├── outline/
│   │       │   └── outline-note.ts # pageOutlineCutNotifier: the note that says how many symbols the worker cut from an outline
│   │       └── navigation/         # definitions, declarations, types, implementations and references; no convert.ts
│   │           ├── peek.ts         # peekPreviews: read-only models for the files a peek previews
│   │           └── opener.ts       # installOpener: opens another file in an Orca tab
│   ├── platform/
│   │   ├── monaco/
│   │   │   ├── monaco.ts           # imports monaco-editor for the editor (the worker entry imports its own); registers PHP, HTML, Twig and Blade; commandRunner runs a Monaco command that takes several arguments
│   │   │   ├── editor-context.ts   # EditorContext: the tab's editor, model and language, as the modules receive them
│   │   │   ├── editor.worker.ts    # Monaco's editor worker entry
│   │   │   ├── monaco-modules.d.ts # types for the Monaco modules that ship none, and for `.css` imports
│   │   │   ├── labels.ts           # Monaco's label service: lists the open document under its file's name, not its model's
│   │   │   ├── theme.ts            # dark and light themes with the semantic token rules
│   │   │   └── languages/
│   │   │       └── blade.ts        # the Blade Monarch grammar over Monaco's HTML grammar
│   │   ├── orca/
│   │   │   ├── frame-host.ts       # Orca's frame API as a BridgeHost
│   │   │   └── settings.ts         # watchSettings: a value read from Orca's settings, now and after each change
│   │   └── page/
│   │       └── notes.ts            # short notes over the editor
│   └── env.d.ts               # the __PHPANTOM_LANGUAGE__ global the pages set
└── dist/                      # build output, committed
syntaxes/
├── blade.configuration.json   # Blade comment, brackets and auto-closing pairs for Orca's own editor, written by hand
└── tm-grammars/               # build output, committed: the grammars the manifest names, and NOTICE with their licences
images/                        # icon, cover and screenshots for the listing in Orca's plugin directory, named in the manifest
scripts/
├── build-editor.ts            # esbuild bundle into editor/dist, drops chunk CSS no page loads, checks Orca's 10 MiB and 200-file limits
├── build-syntaxes.ts          # copies the manifest's grammars from node_modules/tm-grammars, lifts Blade's injections, writes NOTICE
└── lift-injections.ts         # liftInjections and parseGrammar, pure, so tests/scripts/ can test them
tests/
├── worker/                    # mirrors src/ (tests/worker/services/lsp/server.test.ts tests src/services/lsp/server.ts)
├── editor/                    # mirrors editor/src/
├── property/                  # *.property.ts fast-check properties; setup.ts applies FC_NUM_RUNS
├── helpers/                   # archives.ts (builds tar.gz and zip in memory), fake-monaco.ts (a stand-in editor and bridge for the language providers), fake-source.ts, gate.ts (holds a step up until the test lets it go on), monarch-walk.ts, notes.ts (a stand-in page for notes.ts), turn.ts (lets promises settle), worker.ts (a worker behind a fake host and language server)
├── fixtures/fake-server.mjs   # a tiny language server for the server and worker tests
├── scripts/                   # tests for the pure parts of scripts/
├── import-rules.test.ts       # lint refuses a planted import against the layers, in each layer, and allows the right ones
├── ship-set.test.ts           # what Orca's plugin indexer would refuse, install limits, matching versions, listing image limits
├── syntaxes.test.ts           # only Blade claims files, includes resolve, grammar limits, licences present
├── toolkit-page.test.ts       # the toolkit page is a version 2 manifest and names this version's tarball
└── release-workflow.test.ts   # structural checks on release.yml
```

Other top-level files: `docs/` (`CONTRIBUTING.md`, `UPGRADE.md`, `ARCHITECTURE.md`, `SECURITY_ASSESSMENT.md`, `GOVERNANCE.md`, manual smoke runs in `smoke/`, the locator experiment in `spike/`, the HTML sources of the listing icon and cover, and of the toolkit page's social preview, in `listing/`, the README's screenshots that are not listing images, and the toolkit page's hero, in `images/`), and `docs/toolkit-page.yaml`, the manifest that toolkit.noppu.com copies at each release to build this plugin's page, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, `.github/` (workflows `ci`, `fuzz`, `scorecard`, `release`; the `setup-orca` action; Dependabot; CODEOWNERS).

Where new code goes:

- `src/main.ts` only wires the worker to Orca; `createWorker` is where the services meet. Logic belongs in `services/`.
- A request goes to the controller of its group in `controllers/`. A controller only delegates: it finds the document or calls a service, and gives back the answer. It holds no state and no rules. `services/` hold the logic and stay testable without Orca.
- `utils/` and `constants/` are pure and shared with the editor; keep them free of Node-only imports.
- A type shared by the editor and the worker goes in `src/protocol.ts`. Fixed values go in `constants/` or a named constant, not inline.
- Editor code that can run without Monaco stays free of it (`bridge.ts`, `split.ts`, every `convert.ts` and others), so Node tests it. Only `editor/src/platform/monaco/monaco.ts` and `editor/src/platform/monaco/editor.worker.ts` import `monaco-editor`, besides the types in `monaco-modules.d.ts`.
- `editor/src/platform/` wraps what the editor runs on: `monaco/` for Monaco's setup, theme and languages, `orca/` for the bridge's host over Orca's frame API and the reading of settings, `page/` for the notes. `editor.ts`, `attach.ts` and `modules/document/sync.ts` still call Orca directly.
- `editor/src/modules/` holds one folder per domain.
- Imports point down: `editor.ts` and `attach.ts` compose the modules, and the modules use `platform/`. A module never imports a composition file. `platform/` never imports a module, except for the types of the port that `frame-host.ts` implements (`BridgeHost`). Another domain takes only `language/lsp/` from the language domain. State that two modules share is built in `attach.ts` and passed in.
- In the worker, `main.ts` builds everything and nothing imports it, no service imports a controller, and `utils/` and `constants/` import from neither.
- Lint checks these import directions, and where `monaco-editor` is imported (`eslint/no-restricted-imports` in `.oxlintrc.json`). It matches the path as the import writes it. When two blocks there match a file, the later one replaces the earlier one's patterns, so add a pattern to the existing block, or repeat its patterns in the new one. `tests/import-rules.test.ts` plants a bad import in each layer and expects lint to refuse it.
- A language feature gets its own folder under `editor/src/modules/language/`: `provider.ts` registers it with Monaco, `convert.ts` holds its pure conversions and the `parse` that checks PHPantom's answer first (`formatting/` and `navigation/` need only what `lsp/` has). A malformed item of an answer that is a list is left out; an edit, a hover, or an answer whose parts depend on each other, is dropped whole. `null` in an optional field means absent, except in `data`, whose contents only the server reads, and what goes back to PHPantom stays the object it sent. What several features share goes in `lsp/`. A feature never imports another: state that two of them need is built in `register.ts` and passed in. A new feature is added to `register.ts` and to the rule in `.oxlintrc.json` that names every feature.
- A new source file with logic gets a test at the matching path under `tests/worker/` or `tests/editor/`; the binary services share `tests/worker/services/binary/binary.test.ts`. A rule that holds for every input gets a property in `tests/property/`.

## Rules

- Worker code imports only `orca` modules, Node builtins and relative files: Orca loads it without a bundler, and `orca plugin test` refuses any other bare import. Editor code follows the same rule, except for `monaco-editor`, which esbuild bundles into `editor/dist`.
- `editor/dist` is committed and must match a fresh `npm run build`; CI fails on any difference. Rebuild and commit it after changing `editor/src` or bumping `monaco-editor`, `esbuild` or `dompurify`.
- Leave a blank line between a file's header comment and its first import. oxfmt moves a comment that touches an import along with it.
- `dompurify` is a direct dev dependency with an override, and the build swaps Monaco's own copy for it. Bump it there, never through `npm audit fix`.
- `syntaxes/tm-grammars` is committed build output too: never edit it by hand. Rebuild and commit it after bumping `tm-grammars` or changing the manifest's `syntaxes`. Only the `blade` syntax declares `extensions`; a helper grammar with an extension or file name would take over files Orca colours itself.
- No symlinks, archives, files with the executable bit, native modules, bytecode or TTF/OTF fonts in the repo. Orca refuses a plugin that holds one; `tests/ship-set.test.ts` checks every tracked file. That is why `AGENTS.md` and `CLAUDE.md` are two files.
- Orca's limits: 2,000 files and 50 MiB for the folder, 10 MiB per editor file, 1 MiB per `.ts` file, 1 MiB per grammar and 16 syntaxes. Listing images: a square PNG or WEBP icon of 128x128 or more and at most 256 KB, at most 6 screenshots of 1280x800 or more and 1536 KB each, a cover of 800x500 or more and 1024 KB, 8 MB together. Requests from a frame are at most 64 KiB, answers 1 MiB, worker posts 256 KiB, all by Orca's measure (`src/utils/size.ts`).
- `orca-plugin.json` keeps `main` at `src/main.ts` and the three `entry` paths as they are. Its `version` and `package.json`'s must match.
- `PHPANTOM_VERSION` and the SHA-256 pins live in `src/services/binary/release.ts`. A new PHPantom release means new pins for all six assets, and the version also appears in the not-found message in `resolve.ts` and in the README. It also means probing again what `NOT_ASKED` in `editor/src/modules/language/lsp/not-asked.ts` and `TWIG_COMPLETION_TRIGGERS` in `editor/src/modules/language/completion/convert.ts` record: which requests the editor skips in Blade and Twig, and the characters PHPantom completes after in Twig without offering them as triggers.
- The frame drops an answer that edits text (formatting, rename, a resolved code action) when the text moved while it waited, and refuses an edit that reaches another file.
- Every GitHub Action is pinned to a full commit SHA with a version comment, every workflow declares `permissions`, and checkouts use `persist-credentials: false`.
- Releases go through `.github/workflows/release.yml`: a push to `main` whose `orca-plugin.json` version has no `v*` tag is pre-checked, tagged, and published from a run dispatched at the tag. Do not tag or publish by hand.
- A change to an external interface (the `phpantom.*` requests and events, settings, commands, the download, files the worker writes) also updates `docs/ARCHITECTURE.md`, and `docs/SECURITY_ASSESSMENT.md` when it changes a risk or a safeguard.
- Run `npm run fmt:check`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:property` before calling work done.
