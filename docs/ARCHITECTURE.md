# Architecture

orca-phpantom is an Orca plugin that runs as a trusted worker. It opens no listening socket. Orca starts its worker and loads its editor page in each PHP, Blade or Twig tab, and the worker starts one `phpantom_lsp` child per Composer root and talks to it over stdio. This page covers the actors, what each of them does, and every interface the plugin exposes. [SECURITY_ASSESSMENT.md](SECURITY_ASSESSMENT.md) covers what can go wrong.

The file-by-file layout is in [CONTRIBUTING.md](CONTRIBUTING.md#layout).

## Actors

| Actor            | What it is                                                                                                                      | What it can do to the others                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User             | The person editing PHP in Orca                                                                                                  | Opens and edits files, sets the five settings, runs the two commands, clicks the status bar item                                                                                                                    |
| Orca host        | The Orca desktop app                                                                                                            | Installs and starts the plugin, relays requests and events between editor frames and the worker, lists workspaces, opens tabs, saves documents                                                                      |
| Worker           | `src/main.ts` and what it wires: the router, the binary lookup, the PHPantom servers                                            | Walks local workspaces and reads files, watches each Composer root for changes, downloads PHPantom, starts and stops PHPantom processes, runs Git for the gutter and the author lens, posts events to editor frames |
| Editor frame     | One isolated frame per tab, loading `editor/pages/php.html`, `blade.html` or `twig.html` and the Monaco bundle in `editor/dist` | Edits the tab's document through Orca's document session, sends `phpantom.*` requests to the worker                                                                                                                 |
| PHPantom process | `phpantom_lsp --stdio`, one per Composer root, run with the user's rights                                                       | Reads the project, runs PHPStan, PHPCS, PHPMD or Mago when it finds them, answers LSP requests                                                                                                                      |
| GitHub releases  | `github.com/PHPantom-dev/phpantom_lsp/releases`, used only when no PHPantom is installed and `allowDownload` is on              | Supplies the PHPantom archive                                                                                                                                                                                       |

## Actions

### Opening a file

A custom editor never learns its file's path. The frame reads the document from Orca's document session and sends its text to the worker in `phpantom.open` chunks of up to 56 KiB, under Orca's 64 KiB request limit, with the workspace context Orca gave the frame. The router (`src/controllers/router.ts`) then:

1. Finds the workspace. A remote workspace or a WSL share gets the answer `remote`, and the tab keeps highlighting only.
2. Finds the file (`src/services/locate/locate.ts`). It tries files the user is navigating to, then files attached before, then walks the focused workspace and then the other local ones breadth first, each for up to 3 seconds and 80,000 directories and matching files combined, looking for a file of the right type with exactly this text. Without an exact match, the file sharing most of its lines wins, if it is clearly ahead. No match or a tie answers `single-file`.
3. Picks the nearest folder with a `composer.json` between the file and the workspace root (`src/services/locate/workspaces.ts`). A file under a project's `vendor/` belongs to that project.
4. Starts PHPantom for that root if none runs, and sends `textDocument/didOpen`. Two tabs on one file share one open.
5. Answers `ready` with PHPantom's capabilities, and the frame registers only the Monaco features PHPantom offers. It also skips, per language, the requests PHPantom leaves unanswered there (`asksFor` in `editor/src/lsp-convert.ts`): inlay hints and code lenses in Blade, and in Twig semantic tokens, inlay hints, code lenses, the outline, signature help, formatting and rename.

### Typing

The frame batches Monaco's changes and sends them in `phpantom.change` at most 400 ms after the first one, with a version and the expected length. The worker applies them to its copy (`src/services/lsp/mirror.ts`). When the version skips or the length differs, it answers `resync` and the frame opens the document again. Otherwise it forwards the changes as `textDocument/didChange`, or the whole text when another tab on the same file moved PHPantom's copy.

### A request

Completion, hover, formatting and the other features go out as `phpantom.request` with an LSP method and params. The worker first makes sure PHPantom holds this tab's text, sets the document URI, and forwards the request. An answer over 900 KiB or 9,000 objects by Orca's measure (`src/utils/size.ts`) is cut. Completion keeps its leading items and is marked `isIncomplete`; list answers (locations, highlights, symbols, inlay hints, code actions, code lenses) keep their leading items; a resolved code lens keeps its title and the leading places it lists; semantic tokens keep whole tokens; anything else answers `too_large`. The frame drops an answer that edits the text (formatting, rename, a resolved code action) if the text moved while it waited, and refuses a rename or fix whose edits reach other files.

### Navigation and peek

Going to a definition in another file sends `phpantom.navigate`. The worker accepts only a `file:` URI that names an existing file inside a local workspace, remembers the target range for 30 seconds, and asks Orca to open the file. The new tab attaches as above and gets the range back as `reveal`. A tab already showing that file gets a `phpantom.reveal` event.

Previews (peek, Cmd-hover) send `phpantom.peek` with up to 25 `file:` URIs. The worker reads only regular files and returns at most 600 KiB of text, checking each file's size before it reads it. The frame shows each file in a read-only model.

Code lenses go out as `textDocument/codeLens` and `codeLens/resolve` requests, in PHP files only. The frame runs no command a lens names. A lens whose command is `editor.action.showReferences` or `editor.action.peekLocations` with a document, a position and a list of places becomes a link that runs the frame's own `phpantom.openLens` command: one place is opened as a definition is, through `phpantom.navigate`, and several are shown in the peek, with previews from `phpantom.peek`. Any other lens is shown as text. When Orca holds a lens request back, the frame keeps the lenses it has until the text changes.

### Idle release

Each frame sends `phpantom.ping` every 20 seconds. Every 15 seconds the worker releases a document it has not heard from in 3 minutes, as a close would. If that check runs late (the computer slept), it releases nothing that round. A PHPantom with no documents left stops after 10 minutes.

### Files changed on disk

After `initialized`, PHPantom registers file watchers with `client/registerCapability`: `**/*.php`, `**/composer.json`, `**/composer.lock`, `**/.phpantom.toml`, and its YAML, XML, Twig, translation and stylesheet globs. A glob longer than the 65,536 characters Node's matcher accepts is left out, with one line in the plugin log. The worker then watches the Composer root (`src/services/lsp/file-watch.ts`, `src/services/lsp/tree-watch.ts`). It reports each change that matches a watcher, of a kind that watcher asks for, in one `workspace/didChangeWatchedFiles` per burst: 200 ms after the last event, at most 2 seconds after the first, and at most 1,000 changes per notification. A change type is decided when the notification is sent: a path that is gone is deleted, and a rename of a path that still exists, as an atomic save does, is created, or changed when the watcher asks only for changes.

Events inside folders the file locator skips are dropped: hidden folders, `node_modules`, the other generated folders, and `vendor` and `storage` beside a `composer.json`. The exception is the root's `vendor/composer`. PHPantom rescans vendor only when told that `composer.json` or `composer.lock` changed. Composer writes those two before it fills `vendor`, and `composer install` and `dump-autoload` do not touch them. So when `vendor/composer` has been quiet for 1 second, the worker reports `composer.json` as changed.

A folder that is moved, renamed or removed is reported by its own path alone, and PHPantom acts on changes to files only. So when the watch starts, the worker lists the files under the root whose deletion a watcher asks for (`src/services/lsp/known-files.ts`), in the folders the file locator walks, without following symlinks, and over at most 10,000 folders. A folder that goes away is reported as the deletion of each listed file under it, and a folder that appears as the creation of each file in it.

On macOS and Windows one native recursive watch covers the root. Elsewhere each folder the rules follow gets its own watch, at most 10,000 per root; a new folder is watched as it appears, and the files already in it are reported. A folder removed and made again, as a `git checkout` can do, is watched again. A symlinked folder is never followed. Hitting that limit, or running out of system watches (`ENOSPC`, `EMFILE`), is logged once and leaves the rest unwatched. An error on the root's watch is logged and stops watching that root. The watch closes when PHPantom unregisters its watchers, stops or exits.

### Restart

`PHPantom: Restart language servers` stops every PHPantom, forgets the binary and the Git lookup, and posts `restarting` to each open tab, which then attaches again. When a PHPantom exits on its own, its tabs get an `error` status and attach again later. A root is started again after a crash at most 3 times in 5 minutes. After that, opening a file there answers an error until the oldest of those restarts is 5 minutes old or the command runs.

### Binary lookup and download

Before the first server starts, `src/services/binary/resolve.ts` takes the first `phpantom_lsp` that answers `--version`:

1. The `phpantomPath` setting. If that is set and doesn't work, the lookup stops with an error.
2. `PATH`, then `/opt/homebrew/bin`, `/usr/local/bin` and `~/.cargo/bin` (`%USERPROFILE%\.cargo\bin` on Windows), at version 1.1.0 or newer.
3. A copy in the cache folder with a `verified` marker beside it.
4. With `allowDownload` on, the pinned 1.1.0 asset for this platform. Its SHA-256 must match `ASSETS` in `src/services/binary/release.ts` before extraction. Only the `phpantom_lsp` member is taken from the archive, in memory, and written to a fixed path.

After a download the plugin writes a global `.phpantom.toml` that turns on full colouring, unless one exists. A failed lookup is retried after 2 minutes, on a settings change, or on restart.

## External interfaces

### Manifest contributions

`orca-plugin.json` declares the `settings:own`, `workspace:read` and `workspace:write` capabilities, three custom editors (`php` for `.php`, `.module`, `.install`, `.theme`, `.profile`, `.inc` and `.engine`; `blade` for `.blade.php`; `twig` for `.twig`), each with an isolated frame, two settings, two commands and one status bar item.

It also declares seven syntaxes, which are data and run no plugin code. `blade` claims `.blade.php` with the grammar `syntaxes/tm-grammars/blade.json` and the editing rules in `syntaxes/blade.configuration.json` (the `{{-- --}}` comment, brackets and auto-closing pairs). Orca's own editor uses it wherever it shows a Blade file itself: the Source view, and clients where the isolated frame can't run. The other six (`html`, `html-derivative`, `css`, `javascript`, `json`, `sql`) declare no extensions and no file names, so they never colour a file of their own; they exist because Orca resolves a grammar's `include` of another scope only to a syntax in the same plugin. The grammars include `text.xml` too, which the plugin does not ship, so an XML region stays plain. `scripts/build-syntaxes.ts` copies the grammars from the `tm-grammars` package and moves the Blade grammar's injected rules into its top-level patterns, because Orca loads only `scopeName`, `patterns` and `repository` from a plugin grammar. Blade inside an HTML tag came through the part of the injection that can't be moved, so it is not coloured as Blade. The plugin ships no Twig syntax, because Orca already colours `.twig` files in its own editor.

The manifest's `icon`, `cover` and `screenshots` name the images in `images/` that Orca's plugin directory shows on the listing. The plugin itself never reads them. The icon and the cover are rendered from `docs/listing/`.

### Panel requests and events

Declared in `src/protocol.ts`. Every request but `open` and `close` carries the worker's `session`. For a stale session or a document the worker no longer holds, `change`, `request`, `ping`, `gitBaseline` and `gitBlame` answer `detached`, `navigate` answers `failed` and `peek` returns no files.

| Request                | Input                                     | Output                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `phpantom.open`        | Document id, language, workspace, a chunk | `ready`, `pending`, `single-file`, `remote` or `error`                                                                                                                                                                                                                                                                                                |
| `phpantom.change`      | Document id, version, LSP changes, length | `ok`, `detached` or `resync`                                                                                                                                                                                                                                                                                                                          |
| `phpantom.request`     | Document id, LSP method and params        | The result (with `truncated` when a list is cut), `detached` or `error`                                                                                                                                                                                                                                                                               |
| `phpantom.close`       | Document id                               | `ok`                                                                                                                                                                                                                                                                                                                                                  |
| `phpantom.navigate`    | Document id, a URI and a range            | `opened`, or not with `outside-workspace`, `not-a-file` or `failed`                                                                                                                                                                                                                                                                                   |
| `phpantom.peek`        | Document id, URIs                         | The files read, and how many were left out                                                                                                                                                                                                                                                                                                            |
| `phpantom.ping`        | Document id                               | `ok` or `detached`                                                                                                                                                                                                                                                                                                                                    |
| `phpantom.gitBaseline` | Document id, the previous blob id         | The HEAD blob id and text, the id alone when unchanged, `new` with empty text for a file not in HEAD, null, or `detached`                                                                                                                                                                                                                             |
| `phpantom.gitBlame`    | Document id, the previous change token    | The change token, the version blamed, the author names and, per line, an author index (-1 when not committed) and author time; the token alone when unchanged; null when there is no blame (no Git, no repository, no commit, over 20,000 lines, a filter driver it cannot quiet, Git failed), which clears the rows; or `detached`, which keeps them |

The language in `phpantom.open` is `php`, `blade` or `twig`, the one the tab's page sets, and is sent to PHPantom as the document's `languageId`. PHPantom tells a Twig template by its file name, not by that id.

| Event                  | Payload                                                                          |
| ---------------------- | -------------------------------------------------------------------------------- |
| `phpantom.diagnostics` | A document's diagnostics, and how many were left out (`truncated`)               |
| `phpantom.status`      | A document's state: `restarting` or `error` (`stopped` is declared but not sent) |
| `phpantom.refresh`     | Which features to ask for again, when PHPantom asks for that                     |
| `phpantom.reveal`      | A range to show in a document                                                    |

Posts go through `src/services/outbox.ts`, which keeps them under Orca's 200 posts per 10 seconds and 256 KiB each. A newer post of the same kind for the same document replaces a queued one. A diagnostics list too big for one post keeps its most severe entries, and a long status message is shortened.

### Settings, commands and the status bar

- `phpantomPath` (string): full path to `phpantom_lsp`. `allowDownload` (boolean, on by default): whether the plugin may download it. A change clears the cached lookup.
- `codeLenses` (boolean, on by default): whether PHP files show code lenses. Each editor frame reads it and sets Monaco's `codeLens` option, at start and on every settings change; the worker does not read it. Lenses stay off until the first read, and are on if the read fails.
- `authorLens` (boolean, on by default) and `authorLensMode` (string, `lines` or `recent`, `lines` by default): whether PHP files show the author rows, and whether a row names the author of most of a symbol's lines or of its newest committed line. Each PHP editor frame reads both, at start and on every settings change; the worker does not read them. The rows stay off, and no blame is asked for, until the first read; a failed read means on and `lines`.
- `phpantom.status` lists the binary, each server's state and the open files. `phpantom.restart` is described above.
- The `phpantom` status bar item shows idle, downloading, starting, indexing with a percentage, ready, or error, at most once a second. Its tooltip names the version and where the binary came from.

### LSP over stdio

The worker starts `phpantom_lsp --stdio` in the Composer root and speaks JSON-RPC 2.0 with `Content-Length` framing (`src/services/lsp/jsonrpc.ts`). It sends `initialize` with the capabilities in `src/services/lsp/capabilities.ts` (UTF-16 positions, pushed diagnostics, `applyEdit` off, code lenses with refresh, no `window.showDocument`, file watchers registered dynamically with glob strings only) and waits up to 60 seconds for the answer. It answers `workspace/configuration` with `null` for each item, `workspace/applyEdit` with `applied: false`, `client/registerCapability` and `client/unregisterCapability` with `null` after starting or stopping the file watch ([Files changed on disk](#files-changed-on-disk)), and turns the refresh requests into `phpantom.refresh`. It sends `workspace/didChangeWatchedFiles`. It reads `publishDiagnostics`, `$/progress` and error or warning `window/logMessage`. To stop a server it sends `shutdown` and `exit`, closes stdin, and kills the process if it is still there 2 seconds later.

### The download

With `allowDownload` on and no usable binary, the worker fetches `https://github.com/PHPantom-dev/phpantom_lsp/releases/download/1.1.0/<asset>`, following GitHub's redirect. The six assets (macOS, Linux and Windows on x64 and arm64) and their SHA-256 values are pinned in `src/services/binary/release.ts`. The request carries nothing about the user.

### Files the worker writes

- The cache folder: `~/Library/Caches/noppu-labs.phpantom` on macOS, `$XDG_CACHE_HOME/noppu-labs.phpantom` (or `~/.cache/noppu-labs.phpantom`) on Linux, `%LOCALAPPDATA%\noppu-labs.phpantom\cache` on Windows. It holds `1.1.0/<platform>-<arch>/` with the binary and its `verified` marker.
- After a download only: `~/.config/phpantom_lsp/.phpantom.toml` (under `$XDG_CONFIG_HOME` if set, `%APPDATA%\phpantom_lsp\.phpantom.toml` on Windows), created only when no file is there.

The worker writes nothing in workspaces. It watches each Composer root it runs PHPantom for. There it lists folders the file locator walks and checks whether a path exists and is a folder, but reads no file's contents itself; what it reads for a document is what Git returns: the blob for the Git gutter and the blame for the author lens. Edits reach disk through Orca's document session when the user saves.

### Logs

The worker writes to Orca's plugin log: which binary it uses, server starts and stops, released documents, PHPantom's error and warning log messages, messages from PHPantom it could not use, and its stderr tail when it exits.

When Git is not found, the worker logs `Git not found in PATH or the usual folders; the Git gutter stays empty.` once per lookup, and the gutter stays empty. The author lens shares the lookup and the line, and shows no rows.

### Git gutter

The frame marks the lines that differ from `HEAD` in the margin: green for added, blue for modified, red for deleted. It asks `phpantom.gitBaseline` for the attached document and compares the baseline with the live model in Monaco's editor worker.

The frame asks when the editor takes focus, when the tab becomes visible and every 10 seconds while it is visible. After three answers of null in a row it asks about once a minute, until an answer is not null. An answer of `detached` is not counted: the frame keeps its marks and baseline id, as it does when Orca holds a request back. Each request counts against the tab's share of Orca's frame calls that passive requests use (`takePassive` in `editor/src/pacer.ts`), and a request Orca holds back is retried on the next visible tick. The previous blob id travels with each request, so an unchanged file costs one short answer.

The worker finds Git on the first request and keeps the answer until the servers are restarted, so a restart looks again and, when Git is still missing, logs the line again. It looks in the absolute folders of `PATH` (a relative entry is dropped, because Git runs in the document's folder and that folder could otherwise supply the executable; on Windows only a drive path such as `C:\tools` or a UNC path counts, since a root-relative `\tools` would resolve against the drive of whichever folder Git runs in), then in folders where Git is usually installed: `/usr/bin`, `/usr/local/bin`, `/opt/homebrew/bin`, `/opt/local/bin`, `~/.nix-profile/bin` and Nix's system folders on macOS and Linux; the Git for Windows and Scoop folders on Windows. A candidate counts when it is executable and answers `git --version` within 3 seconds. Each candidate is probed once per lookup, not on every request. On a Mac without the Command Line Tools, `/usr/bin/git` is the `xcode-select` stub, and probing it may show Apple's install dialog once each time the worker starts or the servers are restarted. That has not been tried.

Git runs in the document's folder with no shell, and repository config must not run code. Each command that reads the repository carries `-c core.fsmonitor=` (an empty value, because Git 2.35 and older read `false` as a hook path), `-c protocol.allow=never`, `-c safe.bareRepository=explicit`, `--no-optional-locks` and `--literal-pathspecs`. The environment drops every `GIT_*` variable the shell exported, so a `GIT_DIR` or `GIT_INDEX_FILE` cannot redirect the lookup, and sets `GIT_ALLOW_PROTOCOL=` (empty), `GIT_NO_LAZY_FETCH=1` and `GIT_TERMINAL_PROMPT=0`.

A promisor repository's config can name a program for a lazy fetch to run, as `remote.<name>.uploadpack`. Git honours `GIT_NO_LAZY_FETCH` from 2.45.0, and older Git ignores it. `protocol.allow=never` is only a default: a repository's `protocol.file.allow=always` (or the same for `ssh` or `ext`) overrides it. An empty `GIT_ALLOW_PROTOCOL`, which Git honours from 2.6.1, overrides every `protocol.*.allow` and refuses every transport, so the remote's `upload-pack` never starts. A plain `git clone` can carry such config: a tracked folder holding `HEAD`, `refs/heads/<branch>`, `objects/` and a `config` survives the clone, and Git discovers it as a bare repository for the files inside it. `safe.bareRepository=explicit`, which Git honours from 2.38, refuses a bare repository found that way; older Git ignores the key. On Git from 2.38 to 2.44 these two are what stop the lazy fetch; before 2.38 only the empty `GIT_ALLOW_PROTOCOL` does. Both were checked on Git 2.54 with `GIT_NO_LAZY_FETCH` unset, not on older Git. The `--version` probe carries none of these flags: it runs in the temporary folder, not in a repository, with the same environment. Windows hides the console window. Each command stops after 3 seconds or 512 KiB of output.

The worker reads the file's name in `HEAD` with `git ls-tree`, then the blob with `git cat-file`. A file that is not in `HEAD` but is tracked or not ignored gets the id `new` and an empty baseline, so every line shows as added.

The gutter shows nothing for a file outside a Git repository, an ignored file, a binary file, a file over 512 KiB, a name that is a folder, a symlink or a submodule in `HEAD`, a name Git cannot read, a file in a bare repository Git found by discovery (on Git 2.38 and newer), and a case-only rename on a case-insensitive file system.

The marks follow PHPantom's attach. They appear when the tab is `ready`, are dropped when its status is anything else (including `error`), and stay across a restart, which fires `ready` again for the same file. The frame then keeps the installed gutter and its baseline text instead of installing it again and fetching the text anew, and asks at once, sending the previous blob id, so an unchanged file costs one short answer. A request made between the restart and the new `ready`, such as the one when the editor takes focus as the command palette closes, is answered `detached` and changes nothing. A document the locator matched only by shared lines (the approximate match above) still gets a baseline. The usual cause is the right file with unsaved edits, and the lines that differ are then the edits.

### Author lens

In PHP tabs, a row above each class, interface, enum, function, method and constructor in PHPantom's outline names the author of most of its committed lines, or with `authorLensMode` set to `recent` the author of its newest committed line, then `+N` for the N other authors with lines in it. The row's tooltip lists every author with a line count, most lines first. Blade and Twig tabs get no rows: their outline is nearly empty.

The frame asks `phpantom.gitBlame`, and the worker runs `git blame --porcelain --no-textconv --contents -` over the document's text as the worker holds it (its mirror of the editor), so unsaved edits count as lines not committed and never toward an author. The same Git lookup, the same folder and the same hardening as the gutter apply; how the worker also keeps filter drivers and a missing `blame.ignoreRevsFile` from interfering is under risk 9 in [SECURITY_ASSESSMENT.md](SECURITY_ASSESSMENT.md). A file over 20,000 lines answers null without running Git. The blame stops after 10 seconds or 16 MiB of output; the commands before it keep the gutter's 3 seconds and 512 KiB. The answer carries author names, never email addresses.

The rows must not name someone for text that moved. Before it sends, the frame's bridge sends any edits still queued, and refuses when there is no session, Orca holds the request back, or edits are still unsent. It answers with the model version it asked at, or with -1 when the model, the session or the file changed while Git ran. The frame draws only an answer whose version is the model's, then asks PHPantom for the outline (`textDocument/documentSymbol`, as a background request) and draws only if the model has not moved meanwhile. Anything else keeps the rows that are there: a stale answer, `detached`, a refused request or a missing outline. Null clears them. An empty outline, which PHPantom can send while it indexes, also leaves no rows, but its token is not kept, so the next ask gets a full answer.

The change token is `<HEAD commit>:<the worker's document version>`. The frame sends back the token of the answer it last drew, and an unchanged token costs one short answer. The worker's counter starts again at 1 on each attach, so the frame forgets its token on every `ready` (a restart fires `ready` again for the same file), after a `detached` answer and when the rows are turned off.

The frame asks when the setting turns the rows on, at `ready`, when the editor takes focus, when the tab becomes visible, and every 10 seconds while it is visible and the text has not changed for 2 seconds. A change of `authorLensMode` redraws from the last answer without asking Git, when that answer is still about the model's text. Each row is a Monaco view zone after the line above the symbol, with an ordinal lower than the code-lens zone's, so it sits above PHPantom's lens row; it takes the lens row's height and font and starts at the line's first non-blank column. Like Monaco's own lens zones, a row moves with its line on each edit, and adding or removing rows keeps the first visible line where it was on screen. Names go into the page as text, never as markup. The rows follow PHPantom's attach as the gutter's marks do: they appear at `ready`, stay across a restart and are dropped for any other status.
