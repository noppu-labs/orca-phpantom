# Twig smoke run

Date: 2026-12-07. Orca 1.4.293 on macOS arm64, PHPantom 1.1.0 from Homebrew
(`/opt/homebrew/bin/phpantom_lsp`), PHP 8.5.13, Composer 2.10.1. Plugin commit `b3b91a2` on
`feat/twig` (the `twig` editor opens `.twig`).

## How it was run

- PHPantom's `examples/symfony` and `examples/drupal` at tag `1.1.0` (commit `3d1fbc9`) were copied
  to a temporary folder and added to Orca as folder projects with `orca repo add --kind folder`.
  `composer install --no-scripts --no-plugins` was run in the Symfony copy only, so Drupal core was
  not installed.
- The plugin ran under `orca plugin dev load .` as `local.phpantom`, beside the installed
  `noppu-labs.phpantom` 0.5.0.
- Worker checks sent the development worker the requests the editor sends, each through
  `orca plugin dev request`: `phpantom.open`, `phpantom.request`, `phpantom.peek` and
  `phpantom.close`. The cursor column was found by searching the anchor text on its line. No handler
  was added to `src/` for the run.
- Editor checks used `orca plugin shot --editor <file> --in-place --act`, which clicks and types in
  the editor while Orca's window is hidden, then saves a picture. Nothing was saved to disk. What
  this tool can't show is listed under "Not checked".
- PHPantom's own answers were also read over stdio with this plugin's `CLIENT_CAPABILITIES`, where a
  row says "direct".

## Results

Symfony rows are in `templates/demo/index.html.twig`, Drupal rows in
`web/modules/custom/acme/templates/acme-greeting.html.twig`.

| ID  | Claim                                                                  | How    | Result | Evidence                                                                                                                                                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------- | ------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | A `.twig` tab is found on disk and PHPantom is told `twig`             | Worker | Pass   | `phpantom.open` with language `twig` answered `ready` with the template's URI; PHPantom started for the project root                                                                                                                                                                                           |
| T2  | Hover on a variable                                                    | Worker | Pass   | `sender` on line 21: "Twig variable `sender`", `'PHPantom'\|string`, "Passed by `src/Controller/DemoController.php`" (and by the example's `assertions.php`)                                                                                                                                                   |
| T3  | Go to definition on a template name                                    | Worker | Pass   | `'base.html.twig'` on line 1 answers `templates/base.html.twig`                                                                                                                                                                                                                                                |
| T4  | Go to definition on a filter                                           | Worker | Pass   | `initials` answers `src/Twig/AppExtension.php` line 22                                                                                                                                                                                                                                                         |
| T5  | Go to definition on a route declared in YAML                           | Worker | Pass   | `app_demo_legacy` answers `config/routes.yaml` line 14                                                                                                                                                                                                                                                         |
| T6  | Go to definition with two places                                       | Worker | Pass   | `sender` answers `DemoController.php` line 90 and `assertions.php` line 256                                                                                                                                                                                                                                    |
| T7  | Find references on a template name                                     | Worker | Pass   | `'demo/_card.html.twig'` answers the template itself and the `include` on line 17                                                                                                                                                                                                                              |
| T8  | Peek reads PHP, Twig and YAML targets                                  | Worker | Pass   | `phpantom.peek` returned `config/routes.yaml`, `src/Twig/AppExtension.php` and `templates/base.html.twig`, none omitted                                                                                                                                                                                        |
| T9  | Completion after `user.` when the dot is the trigger                   | Worker | Pass   | 6 items: `email`, `setEmail`, `displayName`, `setDisplayName`, `team`, `setTeam`                                                                                                                                                                                                                               |
| T10 | Completion after `sender\|` when the bar is the trigger                | Worker | Pass   | 53 filters, from `abs`                                                                                                                                                                                                                                                                                         |
| T11 | Completion of a template name inside `include '…'`                     | Worker | Pass   | `base.html.twig`, `demo/_card.html.twig`, `demo/index.html.twig`                                                                                                                                                                                                                                               |
| T12 | No completion in HTML text after a full stop                           | Worker | Pass   | `null`                                                                                                                                                                                                                                                                                                         |
| T13 | The requests the editor skips in Twig answer nothing                   | Worker | Pass   | `documentSymbol`, `semanticTokens/full` and `formatting` answered `null`, though the server lists all three as offered                                                                                                                                                                                         |
| T14 | An unknown template offers the fix that changes its name               | Worker | Pass   | With `'demo/_cart.html.twig'` in the document: one quick fix, "Change to 'demo/\_card.html.twig'"; go to definition on the name answers `null`                                                                                                                                                                 |
| T15 | Two templates with the same text are not attached                      | Worker | Pass   | A copy of `_card.html.twig` as `_card2.html.twig` answered `single-file`, reason `ambiguous`; after the copy was deleted `_card.html.twig` answered `ready`                                                                                                                                                    |
| T16 | Unknown templates, routes and filters are reported as the text changes | Direct | Pass   | After a clean open, changes that added `path('app_demo_legasy')`, `sender\|uper`, `extends 'bass.html.twig'` and `include 'nope.html.twig'` each published their diagnostic; fixing a name cleared it                                                                                                          |
| T17 | Completion answers in an expression that is not closed yet             | Direct | Pass   | `{{ user.` and `{{ sender\|` at the end of a line answer the same 6 and 53 items as the closed forms                                                                                                                                                                                                           |
| T18 | The other requests the editor skips in Twig answer nothing too         | Direct | Pass   | `inlayHint` over the whole file, `codeLens`, `signatureHelp` inside `path(` and `badge(`, `rename` on `sender` and on `user`, and `rangeFormatting` over the whole file answered `null`, as did `documentHighlight` and `foldingRange`, which the plugin never asks for. The server lists all seven as offered |
| T19 | No completion inside a `{# #}` comment                                 | Direct | Pass   | `{# user. #}` and `{# sender\| #}`, added to the text sent: `null` after `user.` and after `\|`, both invoked and as the trigger character. In the same session `{{ user.` answered 6 items and `{{ sender\|` 53                                                                                               |
| D1  | Drupal: hover on a template variable                                   | Worker | Pass   | `name` on line 23: `string`, "Declared by the theme hook `acme_greeting` in `…/src/Hook/AcmeHooks.php`", "Passed by `…/src/Controller/GreetingController.php`"                                                                                                                                                 |
| D2  | Drupal: go to definition into `.yml` files                             | Worker | Pass   | `'acme/greeting'` answers `acme.libraries.yml` line 3, `'acme.greeting'` answers `acme.routing.yml` line 1                                                                                                                                                                                                     |
| D3  | Drupal: completion after `attributes.`                                 | Worker | None   | `null`. Drupal core, which declares the `Attribute` class, was not installed in this run                                                                                                                                                                                                                       |
| E1  | The Twig editor colours the template                                   | Editor | Pass   | Tags and keywords, strings, variables, HTML attributes and `{# #}` comments each have their colour, with bracket pairs coloured                                                                                                                                                                                |
| E2  | Typing a dot after `user` opens the list, with no key pressed          | Editor | Pass   | On line 45 the dot was deleted and typed again: the list opened with the six items of T9, `email` marked `string`. It opened in 3 of 10 captures; see "Not checked" for the misses. `docs/images/twig.png` is one of the three                                                                                 |
| E3  | A full stop typed in HTML text opens nothing                           | Editor | Pass   | Typed inside `Legacy` on line 22: no list                                                                                                                                                                                                                                                                      |
| E4  | No error from the Twig page                                            | Editor | Pass   | `orca plugin logs local.phpantom` held no error. Captures logged Chromium's `Blocked aria-hidden` warning for Monaco's input area, which the PHP page logs too                                                                                                                                                 |

## Not checked

The capture tool starts a new editor for every picture, takes at most 20 actions, has no mouse
hover, and does not deliver key chords or `Cmd` shortcuts. The same steps on a PHP file failed in
the same way, so none of these says anything about Twig:

- Why E2's list was missing from 7 of 10 captures. Every capture starts a new editor and types within a moment of it loading, so the likely cause is the dot arriving before the editor has attached, but that was not confirmed. Asked directly, PHPantom answered at once every time: 7 of 7 requests sent 0 to 800 ms after the dot was typed. Typing `{{ user.` in a tab that has been open for a second is worth doing once by hand.
- The hover popup itself. T2 has PHPantom's answer; the popup is the code PHP uses.
- The list opening on a typed `|`. The tool's typed `|` did not open a list in Twig, and its typed
  `>` after `$container-` did not open one in PHP either. T10 has PHPantom's answer, and the dot
  (E2) and the bar are registered together.
- The underline for an unknown template. No capture showed one within its time, for Twig or for a
  PHP syntax error. T14 and T16 show PHPantom reports it; the markers are the code PHP uses.
- Go to definition and peek opening a tab or a preview (T3 to T6 and T8 are the worker's answers),
  the quick fix applied from the lightbulb, the absence of Format Document in the menu, and the
  Source view. These need a hand on the mouse.

## Cleanup

`orca plugin dev unload` removed the development copy, the two folder projects were removed from
Orca, and their folders were deleted. No file under `src/` was changed for the run.
