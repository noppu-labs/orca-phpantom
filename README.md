# PHP, Laravel, Symfony and WordPress for Orca

[![ci](https://github.com/noppu-labs/orca-phpantom/actions/workflows/ci.yml/badge.svg)](https://github.com/noppu-labs/orca-phpantom/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/noppu-labs/orca-phpantom)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/noppu-labs/orca-phpantom/badge)](https://scorecard.dev/viewer/?uri=github.com/noppu-labs/orca-phpantom)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17318/badge)](https://www.bestpractices.dev/projects/17318)
[![OpenSSF Baseline](https://www.bestpractices.dev/projects/17318/baseline)](https://www.bestpractices.dev/projects/17318/baseline-2)

This plugin opens PHP files, Blade and Twig templates and Drupal's PHP files (`.module`, `.theme`
and the rest) in [Orca](https://github.com/stablyai/orca) with an editor backed by the
[PHPantom](https://github.com/PHPantom-dev/phpantom_lsp) language server. PHPantom understands
Laravel, Symfony, WordPress, Drupal, Yii 3, Tempest, PHPUnit and Pest, and detects each one from
the project, with nothing to switch on. The editor follows Orca's theme, font and save
behaviour, and adds:

- errors and warnings as you type, and completion that adds the `use` line for a class
- typing `/**` above a declaration offers a PHPDoc block: `@param` and `@return` where the types
  need more than the signature says, `@throws` for what the body throws, and `@var` for a property
- hover, signature help, inlay hints, go to definition (also into `vendor/`), find references
- quick fixes, code actions, formatting, rename within the file, colouring and an outline
- code lenses above classes and methods: how many references each has, and links to a class's
  tests and to the method a method overrides (the `codeLenses` setting turns them off)
- in PHP files, a row above the code lenses naming who wrote each class and method, from Git
  (see below)
- packages you add with `composer require`, `install` or `update` are known as soon as Composer
  finishes, with no restart

![Completion after $product-> in a Laravel controller, listing the Product model's properties with their types, under code lenses naming each action's route](images/completion.png)

## Install

```
orca plugin install noppu-labs/orca-phpantom
```

Orca shows what the plugin may do and prints an `--approve` flag; run the command again with it.
To try a branch, add it after an `@`, as in `orca plugin install noppu-labs/orca-phpantom@<branch>`.
Upgrading from an earlier version? See [docs/UPGRADE.md](docs/UPGRADE.md).

## Requirements

- Orca 1.4.259 or newer, desktop app. The plugin does not run in the web client.
- Local workspaces. Files in SSH or other remote workspaces open with highlighting only.
- PHPantom 1.1.0 or newer. You don't have to install it yourself (see below).
- Git, optional, only for the change markers and the author rows (see below).
- `php` on the `PATH` Orca starts with. Without it, PHPStan, PHPCS, PHPMD, Pint, PHP CS Fixer and phpcbf don't run, and nothing says why.

## Git change markers

The margin marks the lines that differ from `HEAD`: green for added lines, blue for modified lines and
red where lines were deleted. The marks refresh when the editor takes focus, when its tab is shown
and every 10 seconds. A file that is not in `HEAD` yet shows every line as added. Files outside a Git
repository, ignored files, binary files and files over 512 KiB get no marks. Git is found in `PATH`
and in the usual install folders; without it the margin stays empty and the plugin log says so once, and again after a restart.

## Author rows

In PHP files, a row above each class, interface, trait, enum, function, method and constructor
names its author, such as `Ada Lovelace +2`: by default the person who wrote most of its current
lines, and `+2` for the two others who wrote some. Hover the row to see each author's line count.
The `authorLensMode` setting shows the author of the newest line instead. Lines you have not
committed yet are not counted, and a new method with no committed line has no row. The rows come
from `git blame` of the text in the editor, so unsaved edits are taken into account, and refresh
when the editor takes focus, when its tab is shown and every 10 seconds while you are not typing.
Only names are shown, never email addresses. Files over 20,000 lines, files outside a Git repository
and a repository with no commit yet get no rows. Blade and Twig files have none.

![Author rows such as Priya Raman +2 above a Laravel controller's code lenses, which name each action's route, and the gutter marking uncommitted lines](images/code-lenses.png)

## Frameworks

Nothing needs switching on. Open a file in the project and try these.

### Laravel and Blade

- `view('welcome')` in `routes/web.php` goes to `resources/views/welcome.blade.php`, and
  `config('app.name')` goes to the `name` line in `config/app.php`.
- Eloquent model properties such as `email` complete after `$this->user->`. In Blade, `$loop` inside
  `@foreach` is typed, so `$loop->` completes `index`, `first` and `last`.
- `<livewire:class-counter />` goes to `app/Livewire/ClassCounter.php` for a class component (made
  with `make:livewire --class`). `route('posts.index')` for a Folio page goes to
  `resources/views/pages/posts/index.blade.php` and is not flagged as an unknown route.

- Above a controller action, a code lens names each route that reaches it, such as
  `GET /invitations · invitations.index`, and goes to where the route is registered. Above a model,
  lenses go to its factory, policy and migrations.

More in [PHPantom's Laravel example](https://github.com/PHPantom-dev/phpantom_lsp/tree/1.1.0/examples/laravel).

### Symfony

- A service ID such as `'app.welcome_mailer'` in a controller goes to its definition in
  `config/services.php`. A template name such as `'demo/index.html.twig'` goes to the Twig file,
  which opens in PHPantom's Twig editor.
- Route names complete inside `generateUrl('')`, and an unknown one such as `'app_demoo'` is flagged.
- In a Twig template, names inside `{% extends %}` and `{% include %}` complete and go to the
  template, and a block goes to the block it overrides.
- A Twig filter or function goes to the PHP method behind it, and hover shows its signature. Hover on
  a variable shows its type and the PHP file that passes it.
- `user.` completes the entity's attributes and `|` the filters, as soon as the dot or the bar is typed.
- `path('...')` goes to the route, whether it is declared in PHP or in `config/routes.yaml`.
- An unknown template, route or filter is underlined.

![Completion after user. in a Symfony Twig template, listing the attributes of the User entity the controller passes, with email marked as a string](docs/images/twig.png)

More in [PHPantom's Symfony example](https://github.com/PHPantom-dev/phpantom_lsp/tree/1.1.0/examples/symfony).

### WordPress

- Core's functions and classes come from `php-stubs/wordpress-stubs`, so install it with Composer
  (`composer require --dev php-stubs/wordpress-stubs`). Hover on the result of `get_post()` then
  shows `WP_Post|null`, and `$wpdb->` completes methods such as `get_var()` and `prepare()`.
- A hook name in a theme's `functions.php` goes to the `do_action()` call that fires it.

More in [PHPantom's WordPress example](https://github.com/PHPantom-dev/phpantom_lsp/tree/1.1.0/examples/wordpress).

### Drupal

- `.module` and `.theme` files open in PHPantom's editor. A hook's parameters are typed from core's
  interfaces, so `$route_match->` in `hook_help()` completes `getRouteName()`.
- A service ID such as `'acme.greeter'` goes to its entry in the module's `.services.yml`, which
  opens in Orca's editor. A method called on an injected service goes to the service class.
- In a Twig template, hover on a variable names the theme hook that declares it and the controller
  that passes it.

More in [PHPantom's Drupal example](https://github.com/PHPantom-dev/phpantom_lsp/tree/1.1.0/examples/drupal).

### Yii 3

- In `config/common/routes.php`, a route's action name goes to the controller method.
- Route names complete inside `generate('')` in a view and go to the route that names them.
- An argument that no route has, such as `#[RouteArgument('slugg')]`, is flagged.

More in [PHPantom's Yii example](https://github.com/PHPantom-dev/phpantom_lsp/tree/1.1.0/examples/yii).

### Tempest

- `.view.php` views open in PHPantom's editor, and a loop variable inside them is typed, so
  `{{ $book-> }}` completes the book's `title` and `summary()`.
- A view path in a controller, such as `'/books.view.php'`, goes to the view file.
- Route URIs complete inside `uri('')`.

More in [PHPantom's Tempest example](https://github.com/PHPantom-dev/phpantom_lsp/tree/1.1.0/examples/tempest).

### PHPUnit and Pest

- `assertInstanceOf()` narrows a nullable variable: after it, hover on `$value` shows
  `DateTimeImmutable` without `null`.
- The name in `#[DataProvider('cases')]` goes to the `cases()` method.
- In a Pest test, `$this` is the test case that `tests/Pest.php` binds, so `$this->` completes
  `get()` and the other test helpers.

More in [PHPantom's feature list](https://github.com/PHPantom-dev/phpantom_lsp#context-aware-intelligence).

## Static analysis

PHPantom runs PHPStan, PHPCS, PHPMD and Mago itself when it finds them, and shows their results
beside its own. PHPStan and PHPCS were tested through this plugin, with the gaps listed under Known
gaps. PHPMD, Mago and the settings below are PHPantom's documented behaviour, not tested here.

| Tool    | Runs when                                                                                                                                                                                                                                                | Keys in `.phpantom.toml`                                                            |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| PHPStan | `vendor/bin/phpstan` (then `PATH`) exists and the project has a PHPStan config file or requires `phpstan/phpstan` or a Laravel PHPStan extension such as Larastan directly. A Laravel app with neither such an extension nor a config file is left alone | `[phpstan]` `command`, `memory-limit` (default `"1G"`), `timeout` (default `60000`) |
| PHPCS   | `vendor/bin/phpcs` or `phpcs` on `PATH` exists                                                                                                                                                                                                           | `[phpcs]` `command`, `standard` (such as `"PSR12"`), `timeout` (default `30000`)    |
| PHPMD   | PHPMD 3 is installed and the project has a PHPMD config file, or `ruleset` is set                                                                                                                                                                        | `[phpmd]` `command`, `ruleset`, `timeout` (default `30000`)                         |
| Mago    | `mago.toml` is at the project root: `lint` runs when it has a `[linter]` table, `analyze` when it has `[analyzer]` (on a Laravel project, only if `mago.toml` also wires up an extension)                                                                | `[mago]` `command`, `lint`, `analyze`                                               |

PHPantom documents that `command = ""` switches a tool off and `command = "path/to/tool"` uses
another binary, and that `[diagnostics]` `workspace = true` also checks unopened files in the
background. For example, to check against PSR-12 and switch PHPStan off:

```toml
[phpcs]
standard = "PSR12"

[phpstan]
command = ""
```

All the keys are in [PHPantom's configuration reference](https://phpantom-dev.github.io/phpantom_lsp/1.1.0/configuration/).

## File types

| Files                                                          | Opens in                | Notes                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.php`                                                         | PHPantom's editor       | Includes Tempest's `.view.php` views                                                                                                                                                                                                  |
| `.blade.php`                                                   | PHPantom's Blade editor | In Source, and where the Blade editor can't run, Orca colours the file with the Blade grammar this plugin ships                                                                                                                       |
| `.module`, `.install`, `.theme`, `.profile`, `.inc`, `.engine` | PHPantom's editor       | Drupal's PHP files, opened here in every project. One that isn't PHP (a Debian `.install`, say) shows as plain text, and PHPCS, if present, reports `Internal.NoCodeFound` on it; pick Source in the view toggle to use Orca's editor |
| `.twig`                                                        | PHPantom's Twig editor  | Also `.html.twig`. In Source, Orca colours the file with its own Twig grammar                                                                                                                                                         |
| `.yaml`, `.yml`, `.xml`, `.env`                                | Orca's editor           | This plugin doesn't open them                                                                                                                                                                                                         |

Outside a Drupal site, list Drupal's extensions without the dot (`module`, `inc` and so on) under
`[indexing]` `extensions` in `.phpantom.toml` so PHPantom also indexes the files you haven't opened.

## Finding the PHPantom binary

The plugin uses the first `phpantom_lsp` it finds here:

1. The `phpantomPath` setting, if you set one.
2. Your `PATH`, then `/opt/homebrew/bin`, `/usr/local/bin` and `~/.cargo/bin` (on Windows,
   `%USERPROFILE%\.cargo\bin`), in case Orca started without your shell's `PATH`.
3. A copy it downloaded earlier.
4. A fresh download of PHPantom 1.1.0 from GitHub, checked against its SHA-256, if `allowDownload` is on.

If `phpantomPath` doesn't point at a working `phpantom_lsp`, the plugin shows an error and stops
there. A copy on `PATH` older than 1.1.0 is skipped. Downloads go to the plugin's cache folder (on
macOS, `~/Library/Caches/noppu-labs.phpantom`); hover the status bar item for the version and its source.

## Commands

- `PHPantom: Show status` (or a click on the status bar item) lists the binary, servers and open files.
- `PHPantom: Restart language servers` stops every PHPantom the plugin started, and open editors
  start them again within seconds. Run it after installing PHPantom or after a failed download.

## Settings

- `phpantomPath`: full path to `phpantom_lsp`. Leave it empty to use `PATH` or the download.
- `allowDownload`: whether the plugin may download PHPantom when none is installed. On by default.
- `codeLenses`: whether PHP files show code lenses above classes and methods. On by default. Open
  tabs follow a change at once.
- `authorLens`: whether PHP files show the author rows. On by default. Turned off, the plugin runs no
  `git blame`.
- `authorLensMode`: `lines` (the default) names the author of most of a symbol's current lines,
  `recent` the author of its newest committed line.

## Colouring

With its `[semantic-tokens]` mode set to `full`, PHPantom colours classes, methods, functions,
properties, variables, attributes and Blade tokens. Its own default, `contextual`, marks only
parameters, template parameters, deprecated symbols and static member references.

Twig files are coloured by Monaco's Twig grammar only: PHPantom 1.1.0 sends no semantic colours for
Twig.

When the plugin downloads PHPantom, it also writes a global PHPantom config that turns full
colouring on, unless you already have one. The file is `~/.config/phpantom_lsp/.phpantom.toml`
(under `$XDG_CONFIG_HOME` if you set it, and `%APPDATA%\phpantom_lsp\.phpantom.toml` on Windows).
An existing file is never changed. Set `mode = "contextual"` there to go back.

If you installed PHPantom yourself, the plugin leaves the config to you, since other editors may
share it. A copy the plugin downloaded before version 0.2.1 gets no file either, because the plugin
reuses that copy instead of downloading again. In both cases, add these two lines to the global
file, or to `.phpantom.toml` at a project's root:

```toml
[semantic-tokens]
mode = "full"
```

### Blade in Orca's own editor

The plugin also ships a TextMate grammar for Blade, so a `.blade.php` file keeps its colours when
Orca's own editor shows it: in the Source view beside PHPantom's editor, and in a client that can't
run PHPantom's editor, such as Orca in a browser. Directives, `{{ }}`, `{!! !!}`, `{{-- --}}`, the
PHP inside `@php` blocks and `<?php ?>` tags, and the HTML, CSS and JavaScript around them are
coloured. Blade inside an HTML tag is not yet: in `class="{{ $x }}"` the echo takes the string's
colour, and a directive written inside a tag, such as `@class([...])`, is read as an HTML
attribute, so parts of it are marked invalid. See [Known gaps](#known-gaps).

The grammar is Laravel's own, from the [Laravel VS Code extension](https://github.com/laravel/vs-code-extension),
copied from the [tm-grammars](https://github.com/shikijs/textmate-grammars-themes) package with the
HTML, CSS, JavaScript, JSON and SQL grammars it embeds. Those helper grammars colour only what a
Blade file embeds. They claim no file of their own, so your `.html`, `.css` and `.js` files open as
before.

## Using it with Autocomplete

[Autocomplete](https://github.com/actus7/orca-autocomplete) also opens `.php` files, so with both on
only one of them opens a PHP file, and which one is not confirmed yet ([details](docs/smoke/v1-smoke.md)).
To switch a file to PHPantom, use the view toggle at the top right of the editor tab, beside Source.

## Known gaps

- The Git change markers need PHPantom attached to the file, so they are hidden while PHPantom is in
  `error`. A file renamed only in letter case on a case-insensitive file system gets no markers.
- Symfony's YAML and XML files, Drupal's `.yml` files and `.env` open in Orca's editor without
  PHPantom's completion and navigation. Go to definition still opens them, such as a Drupal
  `.services.yml` file from PHP or `config/routes.yaml` from Twig.
- Go to definition from Twig into a YAML or XML file opens it in Orca's editor at the top of the
  file, not at the line.
- In Twig files PHPantom 1.1.0 offers no outline, inlay hints, code lenses, signature help,
  formatting or rename, so the editor does not show them.
- In Twig, unknown routes and filters are reported only once `vendor/` is installed.
- In a Composer project that doesn't use Twig, a `.twig` file gets colouring only.
- In a folder with no `composer.json`, a `.twig` file starts PHPantom for the whole folder, as a
  `.php` file does there, and downloads PHPantom first if none is installed and `allowDownload` is
  on. With PHPantom 1.1.0, template names and blocks still complete and lead to their definitions
  there, but no errors or warnings are shown.
- A template named `.html` or `.htm` is not opened by this plugin.
- Workspace symbol search is not shown.
- Code lenses are off in Blade files, where PHPantom 1.1.0 puts a stray one such as `0 references`
  on a line of the template's HTML.
- A class referenced thousands of times lists only the first references that fit in one answer from
  the plugin, and a note says how many were left out. In a file whose lenses together list
  thousands of places, the last lenses are missing, with no note.
- Livewire 4's single-file components (the `make:livewire` default) don't resolve or complete in a
  `<livewire:...>` tag, a gap PHPantom 1.1.0 lists itself. Class components work.
- In a Drupal site, opening a file under `web/core` (say, by going to `ControllerBase`) starts a
  second PHPantom for `web/core`, which has its own `composer.json`. That server doesn't see the
  project's `vendor/`, so it flags Symfony classes such as `RedirectResponse` as unknown there.
- Go to definition opens a very large file such as the 6 MB `wordpress-stubs.php`, but its tab
  attached to PHPantom in only one of four tries, so hover and navigation in it may not work.
- PHPStan and PHPCS results may not appear for a file opened while PHPantom is still starting. In
  our test that first open got none in 90 seconds; opening it again later showed them within 5 seconds.
- PHPStan and PHPCS results stay as they were after you edit. The plugin doesn't send PHPantom a
  save notice (`didSave`), and that is what made PHPantom run them in a test outside Orca. A saved
  file now reaches PHPantom as a file changed on disk; we haven't checked whether that runs them.
- PHPantom documents that most `.phpantom.toml` changes apply within seconds, and that the PHP
  version and indexing strategy need a restart. We haven't checked this through the plugin, so if a
  change has no effect, run `PHPantom: Restart language servers`.
- Rename works within the open file only. A rename or quick fix that would touch other files is
  refused, and so is the Twig quick fix that creates a missing template.
- Inlay hints are off in Blade files, where PHPantom 1.1.0 adds stray ones such as `value:` after `{{`.
- In Orca's own editor (Source), Blade written inside an HTML tag is not coloured as Blade. Laravel's
  grammar adds those rules through TextMate injections, which Orca's plugin grammars don't load yet,
  so the plugin moves them to where Orca reads them and that covers Blade outside tags only.
  PHPantom's Blade editor is not affected.
- In a very large class the outline lists only the leading methods (about 1,300 of 5,820); the rest, and their author rows, are left out, and a note over the editor says how many.
- A tab whose file the plugin can't identify gets highlighting only and tries again after you save.
  Two files with the same text can't be told apart, such as a Drupal template copied unchanged into
  a theme, until one of them is edited and saved.
- A template from `vendor/` that you open other than by go to definition can attach to the
  project's edited copy of it, such as a Symfony bundle template overridden under
  `templates/bundles/` or a Laravel view published to `resources/views/vendor/`. The plugin doesn't
  look in `vendor/` for the file and takes the copy, which shares most of its lines, for the
  template with a few unsaved edits. Hover, completion and errors in that tab then come from the
  copy.
- A `vendor/` tab opened by go to definition gets highlighting only when you switch back to it
  with unsaved edits, or after Orca restarted the plugin.
- Undo history and the cursor position reset when you switch back to a tab; unsaved text is kept.
- After a failed download the plugin waits two minutes to retry. Changing a setting or running
  `PHPantom: Restart language servers` retries at once.
- A tab that was already open when the plugin loaded may not attach until you open it again.
- A file changed on disk while its workspace is in the background updates only when you switch back.
- Errors and warnings appear a moment after a file opens. In a big project the first completions wait
  for indexing, shown as `indexing` in the status bar.
- PHPantom lets go of a file about three minutes after you close its tab or switch away from it.

The test runs behind this README, with checklists for what needs a person at the keyboard, are in
[docs/smoke/v1-smoke.md](docs/smoke/v1-smoke.md), [docs/smoke/frameworks-smoke.md](docs/smoke/frameworks-smoke.md) and [docs/smoke/git-gutter-smoke.md](docs/smoke/git-gutter-smoke.md).

## Contributing

Report bugs and request features in the
[issue tracker](https://github.com/noppu-labs/orca-phpantom/issues). Report security problems
privately, as [SECURITY.md](SECURITY.md) describes. Changes come in as pull requests.

See [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) for the local setup, the checks CI runs and how
releases are cut. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes how the plugin works and
its interfaces, [docs/UPGRADE.md](docs/UPGRADE.md) what to do when you update,
[docs/SECURITY_ASSESSMENT.md](docs/SECURITY_ASSESSMENT.md) the risks it guards against, and
[docs/GOVERNANCE.md](docs/GOVERNANCE.md) who maintains it.

## Credits

- [PHPantom](https://github.com/PHPantom-dev/phpantom_lsp) does all the PHP and framework work.
- Parts of the language server plumbing, the binary lookup and the editor come from
  [Autocomplete](https://github.com/actus7/orca-autocomplete) by actus7 (MIT), see `THIRD_PARTY_NOTICES.md`.
- The Blade grammar for Orca's own editor is Laravel's (MIT), and the grammars it embeds come from
  VS Code (MIT), all through [tm-grammars](https://github.com/shikijs/textmate-grammars-themes) (MIT).
  Their licences are in `syntaxes/tm-grammars/NOTICE`.
- The icon is the PHP logo by Colin Viebrock (CC BY-SA 4.0), on a dark tile.

## License

MIT, except the icon (`images/icon.png` and its source), which is CC BY-SA 4.0. See `LICENSE` and
`THIRD_PARTY_NOTICES.md`.
