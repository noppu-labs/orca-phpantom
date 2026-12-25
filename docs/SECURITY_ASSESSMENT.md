# Security assessment

This page lists what could go wrong in orca-phpantom, how likely and costly each problem is, and what the code does about it. It was last reviewed for version 0.8.4. A change to the binary lookup, extraction, the `phpantom.*` requests, file location, file watching or the release pipeline should update it. [ARCHITECTURE.md](ARCHITECTURE.md) describes the actors and interfaces named here.

To report a vulnerability, see [SECURITY.md](../SECURITY.md).

## What is worth protecting

- The user's machine and account. The worker and every PHPantom it starts run with the user's rights and Orca's environment.
- The user's files, inside their workspaces and outside.
- The text in each tab. A change applied to the wrong text, or an edit from a stale answer, corrupts the file on the next save.
- The plugin itself, because a tampered commit or release would run inside every user's Orca.

## Trust boundaries

- The worker trusts the Orca host: its workspace list, its settings and the panel requests it relays.
- Each editor frame is isolated. The worker checks its requests: a document must be attached under the current session, chunks must arrive in order, and a change must match the expected version and length.
- PHPantom's output is untrusted input. So is the downloaded archive until its SHA-256 matches the pin.
- Git, which the worker runs in the repository of an open document for the Git gutter, is trusted as the user's own when it comes from `PATH` or a usual install folder. The repository's config is not trusted (see risks 6 and 9).
- A `phpantom_lsp` the user installed, on `PATH`, in a well-known folder or named in `phpantomPath`, is trusted as the user's own.
- Project files are the user's data, but PHPantom runs project tools such as `vendor/bin/phpstan` when it finds them.

## Risks

### 1. A tampered PHPantom download

Impact: high. Likelihood: low.

The download URL and the SHA-256 of each platform's archive are pinned in `src/services/binary/release.ts`. The whole archive is hashed before anything reads it, and a mismatch stops it. The binary is written to a temporary file, made executable and renamed into place beside a `verified` marker. Downloading needs `allowDownload`, which the user can turn off.

What remains: a cached copy is trusted on its marker and a working `--version`, and is never hashed again, so anything running as the user can replace it. Installed copies are not pinned at all, and the lookup runs `--version` on every candidate it finds. The download is held in memory with no size limit.

### 2. A hostile archive

Impact: medium. Likelihood: very low, since only an archive that matches the pin is ever parsed.

Extraction (`src/services/binary/extract.ts`) reads one member from memory with Node's zlib and writes it to a fixed path, so no name from the archive becomes a path. A tar header whose size cannot advance the walk or runs past the buffer throws, and so does a zip entry whose data runs into the central directory or an unsupported compression method. fast-check properties feed it corrupted and cut archives, 1,000 runs per property on each pull request and 10,000 weekly.

What remains: gunzip and inflate have no output limit.

### 3. Malformed LSP output

Impact: medium, since an exception in the stdout handler would end the worker and detach every tab. Likelihood: low.

`src/services/lsp/jsonrpc.ts` drops a body that is not JSON, skips and logs one that is not an object, and discards a header without a length. A notification handler that throws, or a notification without params, is caught and logged, and every event the server pool handles runs inside a guard (`src/services/lsp/server-pool.ts`). `initialize` must answer within 60 seconds. An answer too big for Orca is cut or refused before it leaves the worker. A code lens runs nothing PHPantom names: the frame makes a link only of a lens that lists places, checks each place's fields first, and opens them with its own command through `phpantom.navigate` and `phpantom.peek`, which keep their checks. Any other lens is text. The frame checks each field it reads of an answer before it uses it, every position in a file as a non-negative integer. A malformed item of an answer that is a list is left out, an outline symbol with its children; any other answer with a malformed part is dropped, and an edit is never applied in part; the worker and the frame both cap an outline at 32 levels. A root is started again after a crash at most 3 times in 5 minutes, then not until that window passes or the user runs the restart command.

What remains: `Content-Length` has no limit, so a frame is buffered in full whatever size it declares. The checks look at the shape of an answer, not at what it says: PHPantom's text and edits reach the editor as sent, cut only for size.

### 4. A workspace file opened outside the workspace root

Impact: medium. Likelihood: low.

The file search walks only local workspaces and does not enter symlinked folders. It reads only files whose name is of the tab's language: PHP's and Drupal's PHP extensions, `.blade.php`, and since 0.6.0 `.twig`; the same checks apply to each. A document attaches only to a file inside a local workspace, and its Composer root stays inside that workspace. `phpantom.navigate` refuses a URI that is not `file:`, that names no existing file, or that lies outside every local workspace, and it asks Orca to open a workspace-relative path.

What remains: `navigate` does not resolve symlinks, so a link inside a workspace can lead to a file outside it. `phpantom.peek` reads any `file:` URI the frame sends with no workspace check, so script running in a frame can read any file the user can. Those URIs also come from PHPantom's answers: definition and reference locations, and the places a code lens links to. Peek reads only regular files, returns at most 25 files and 600 KiB in all, and checks a file's size before reading it, so a device, a FIFO or a huge file is never read.

### 5. The bundled Monaco and its DOMPurify advisories

Impact: medium, because script in a frame can send every `phpantom.*` request, `peek` included. Likelihood: low.

PHPantom's hovers and its completion and signature documentation are rendered by Monaco's Markdown renderer, which sanitizes with DOMPurify. The plugin never marks Markdown as trusted, so command links stay off. The editor does not set Monaco's `markdownImages` option, and the standalone editor defaults its allowed origins to none, so a hover shows no remote image. The Orca 1.4.278 app bundle also serves plugin files with a Content-Security-Policy whose `img-src` and `connect-src` allow only the plugin's own files, `data:` and `blob:`. The bundle holds Monaco 0.58.0 with DOMPurify 3.5.1. Monaco ships its own copy, 3.4.17, which has two advisories (GHSA-hrxw-jjj6-2g2j, GHSA-qm7q-q8h9-jg8q), both in the `SAFE_FOR_TEMPLATES` option, which Monaco never sets. The build replaces that copy with the `dompurify` package this repository pins (`scripts/build-editor.ts`), and `tests/ship-set.test.ts` fails when the bundle, the lockfile and the notices disagree on its version. Each frame is isolated (`"frame": "isolated"`).

What remains: a fix reaches users only after `npm run build` and a release. A DOMPurify fix needs only a `dompurify` bump, a build and a release; a Monaco fix still needs a Monaco bump. Dependabot raises those bumps as their own group. Whether Orca's Content-Security-Policy covers the editor frame was read from the app bundle, not tested in a tab.

### 6. Opening an untrusted project runs its tools

Impact: high. Likelihood: medium, since it depends on what the user opens.

The plugin starts PHPantom for any PHP file in a local workspace, and PHPantom documents that it runs PHPStan, PHPCS, PHPMD, Mago, Pint, PHP CS Fixer and phpcbf from the project's `vendor/bin` or `PATH` when it finds them. Remote workspaces get no PHPantom.

What remains: opening a file in a hostile repository runs that repository's tools with the user's rights. The README's static analysis section says which tools run and how to switch each one off in `.phpantom.toml`.

Git is a second way in, through the Git gutter and the author lens (risk 9). Repository config can make Git run commands: `core.fsmonitor` names a program Git starts, and a promisor remote's `remote.<name>.uploadpack` names the one a lazy fetch starts. The plugin empties `core.fsmonitor` on every Git command. It stops a lazy fetch with `GIT_NO_LAZY_FETCH=1`, which Git honours from 2.45.0. Older Git ignores that variable, and `-c protocol.allow=never` alone does not cover it, because a repository's `protocol.file.allow=always` (or `ssh`, or `ext`) overrides that default. So the plugin also sets `GIT_ALLOW_PROTOCOL=` (empty), which Git honours from 2.6.1 and which overrides every `protocol.*.allow`, refusing every transport.

Git does not copy `.git/config` on `git clone`, but a clone can still carry repository config, through an embedded bare repository. A tracked folder such as `vendor/pkg/` holding `HEAD`, `refs/heads/main`, `objects/.keep` and a `config` survives the clone, and Git then discovers it as a bare repository for files under it, with that `config` as its own. A `config` that sets `extensions.partialClone`, `remote.origin.promisor`, `remote.origin.uploadpack` and `protocol.file.allow=always` runs the named program at the first missing object. Every command carries `-c safe.bareRepository=explicit`, which Git honours from 2.38 and older Git ignores; it refuses such a repository, so the gutter shows nothing for the file. On Git older than 2.45, `GIT_ALLOW_PROTOCOL=` and `safe.bareRepository=explicit` are what keep the planted program from running; on Git older than 2.38 only `GIT_ALLOW_PROTOCOL=` does. Both cases were checked on Git 2.54 with `GIT_NO_LAZY_FETCH` unset, not on older Git. Unlike PHPantom's tools, the gutter cannot be switched off in `.phpantom.toml`. The author lens can be switched off with the plugin's `authorLens` setting in Orca, and then the frame asks for no blame.

### 7. A tampered plugin release

Impact: high. Likelihood: low.

The plugin has no runtime dependencies. CI installs from the committed lockfile with install scripts off, and every GitHub Action is pinned to a commit. `editor/dist` is generated from `editor/src` by `scripts/build-editor.ts`; Orca installs plugins from the repository and runs no build, so it is committed, and CI rebuilds it on every pull request and fails on any difference. The same holds for `syntaxes/tm-grammars`, the TextMate grammars `scripts/build-syntaxes.ts` copies from the `tm-grammars` package. A grammar is data: Orca checks it against its own schema, compiles it in a worker it can stop, and gives it no access to the plugin's worker or to files, so a bad grammar can miscolour or stall the colouring of a Blade file in Orca's own editor and nothing more. `tests/ship-set.test.ts` fails on any file Orca's indexer would refuse. `release.yml` tags only a commit on `main` whose `orca-plugin.json` and `package.json` versions match, and publishes the `git archive` tarball with a build provenance attestation, `release-entry.json` and checksums. [SECURITY.md](../SECURITY.md#verifying-releases) shows how to verify a release.

What remains: whoever can merge to `main`, one maintainer today (see [GOVERNANCE.md](GOVERNANCE.md)), controls the release. The rulesets that `release.yml` expects belong in the repository settings, and as the organization's only admin the maintainer can bypass them. An install straight from the repository has no attestation of its own; the check is to compare Orca's content hash with `release-entry.json`.

### 8. Watching the project for PHPantom

Impact: low: a flood of events or watches slows the worker or uses up the system's file watches, and does not touch files. Likelihood: low.

The worker watches only the root of a PHPantom it started, so only local workspaces: the nearest folder with a `composer.json` inside the workspace, else the workspace folder. PHPantom chooses the globs, but they only filter what the worker sends back: every path reported lies under that root. The worker lists folders and checks whether a path exists and is a folder, but reads no file's contents; the listing and, on Linux, the per-folder watch never follow a symlinked folder. Events in hidden folders, `node_modules`, and `vendor` and `storage` beside a `composer.json` are dropped. Events in the root's `vendor/composer` are not forwarded either; once they stop for 1 second, `composer.json` is reported as changed. The listing and, on Linux, the per-folder watch stop at 10,000 folders per root; running out of system watches is logged, not thrown. A burst of changes is sent after 200 ms without events, and at the latest every 2 seconds, 1,000 to a notification. The watch closes with the server.

What remains: PHPantom's globs are matched as they come, with no bound on what they cost. Matching `{a,b}` written 16 times takes about 6 seconds on Node 24, and it runs for every change, so such a glob from a faulty PHPantom would stall the worker and every PHP tab, though not Orca. PHPantom already runs with the user's rights, so this guards against a bug, not an attacker; a glob longer than the 65,536 characters Node accepts is left out with one log line. The folder limit does not bound files, so a folder with very many files that appears at once, from a checkout or a copy, costs the worker a check of each file. On macOS and Windows the native recursive watch still receives events from `vendor` and `node_modules` before dropping them, so a large `npm install` costs the worker some work. Whether the native watch reports changes behind a symlinked folder depends on the platform.

### 9. The Git gutter and the author lens

Impact: medium, since Git reads the repository of the file the user opened, and that config can name programs to run. Likelihood: low. It needs repository config written by someone else, which arrives as files (an archive, a copied folder or a synced drive that includes `.git`) or through a clone that carries an embedded bare repository, and the known ways that config runs a program are blocked as described under risk 6.

A gutter request carries a document ID and a session. The worker takes the path from the attached document, never from the frame, and runs Git with literal arguments and no shell, in the document's folder. It looks for Git on the first request and again after a restart of the servers, in the absolute folders of `PATH` and in the usual install folders, and drops relative `PATH` entries, because that folder could supply the executable. On Windows a root-relative entry such as `\tools` is dropped too, because it resolves against the drive of the folder Git runs in. Each command stops after 3 seconds or 512 KiB of output. The hardening against repository config is described under risk 6: an empty `core.fsmonitor`, `GIT_NO_LAZY_FETCH=1`, `protocol.allow=never`, `GIT_ALLOW_PROTOCOL=` (empty) and `safe.bareRepository=explicit`. The worker also drops every `GIT_*` variable it inherited, so a `GIT_DIR` or `GIT_INDEX_FILE` from the shell cannot point Git at another repository. The frame's previous blob ID is used only for equality. If Git is not found, the gutter stays empty and the plugin log gets one line per lookup.

The author lens adds a `phpantom.gitBlame` request, with the same document ID, session, path rule, Git lookup, folder, environment and flags. It runs five commands: `git rev-parse --verify --quiet HEAD`, then `git ls-tree -z <HEAD commit> -- <name>`, then `git config --name-only --get-regexp '^(filter\..*|blame\.ignorerevsfile)$'`, then `git --version`, once per Git path until Git reports a version it can read, then `git blame --porcelain --no-textconv --contents - <HEAD commit> -- <name>`, with the worker's copy of the document on stdin; Git older than 2.41 refuses a revision with `--contents`, so there the blame runs without `<HEAD commit>`. The first four keep the 3 seconds and 512 KiB and answer null when they exit with an error, except `git --version`, whose failure of any kind only drops the revision from that blame, and `ls-tree` also answers null when `HEAD` holds a symlink, a submodule or a folder at the name; the blame stops after 10 seconds or 16 MiB. When Git cannot finish the blame or any of the first three (a time limit, an output cap, a signal), the request fails, which keeps the rows on screen and holds back the poll until the text changes or the tab is focused or shown. A document over 20,000 lines answers null before any Git runs. The frame's previous change token is used only for equality.

Blame can run programs that repository config names, in two ways the gutter's reads do not. A diff driver's `textconv` is one; `--no-textconv` turns it off. The other is a filter driver: blame converts the text it reads from stdin as if it were the worktree file, which runs the `clean` command or the long-running `process` command that `.gitattributes` and config name for it. Blanking `clean` alone is not enough, because `process` still runs, and a `required` driver whose commands are blank fails the blame. So the worker lists the configured keys under `filter.` (names only, from every config scope) and passes `-c filter.<name>.clean= -c filter.<name>.process= -c filter.<name>.required=false` for each driver, including one with an empty name (`[filter ""]`, keys such as `filter..clean`, which a `.gitattributes` line `filter=` selects). On Git 2.54 this stopped both commands, for an empty name too, and let the blame finish. A `-c` value splits at its first `=`, so a driver whose name holds `=` cannot be named that way; the worker then answers null and runs no blame. If the config lookup fails for any reason other than finding no key, it answers null too, since the drivers are then unknown. When `blame.ignoreRevsFile` is set (often in the user's global config) and names a file this repository lacks, Git exits non-zero. Git reads a relative path from the top of the worktree, and the same failure follows from a file it cannot read, a folder, or a line that is no object name. The worker runs the blame with `LC_ALL=C` and retries once with `--no-ignore-revs-file` only when Git's error output starts with `fatal: could not open object name list:` or `fatal: invalid object name:`. Any other failure answers null without a second run, and so does a message the worker does not recognise.

The answer carries author names and author times. The worker never reads the `author-mail` lines, so no email address reaches the frame. The frame puts each name into the page as text (a text node in the row, `textContent` in its tooltip), never as markup, so a name such as `<b>` shows as typed.

What remains: the lookup runs `git --version` on each candidate until one answers, so a `git` that is earlier in `PATH` than the one the user means runs with the user's rights. On a Mac without the Command Line Tools, `/usr/bin/git` is the `xcode-select` stub, and probing it may show the install dialog once each time the worker starts or the servers are restarted; that has not been tried. `GIT_ALLOW_PROTOCOL=` and `safe.bareRepository=explicit` as the guards against a lazy fetch on Git older than 2.45 were checked on Git 2.54 with `GIT_NO_LAZY_FETCH` unset, not on older Git. On Git older than 2.38 an embedded bare repository is not refused, so the gutter can compare the file with that repository's `HEAD`; the marks are wrong, but no transport runs. Only `core.fsmonitor`, a promisor remote's `uploadpack`, the `protocol.*.allow` keys, `textconv` and the filter drivers were looked at; the repository's other config has not been audited key by key. `git config --name-only` needs a Git that knows the option; which release added it was not checked. A Git without it exits with a usage error, the worker answers null, and the author lens shows no rows: it fails safe. The filter override was checked on Git 2.54 only. A blobless or partial clone lacks the history blame needs, and the blocked lazy fetch makes Git exit with an error, so the worker answers null and there are no rows: that is the safeguard working. Author names are shown to whoever looks at the screen, as `git blame` would show them.
