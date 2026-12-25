# Upgrading

Every version from 0.2.0 to 0.8.4 needs Orca 1.4.259 or newer and PHPantom 1.1.0 or newer, and
has the same commands. The settings are the same too, except that 0.4.0 adds `codeLenses` and
0.8.0 adds `authorLens` and `authorLensMode`. If you are more than one version behind, read each
section from yours up.

## From 0.7.x

Nothing to do. Behaviour you may notice:

- **Author rows** (0.8.0). In a PHP file, a row above each class, interface, trait, enum, function,
  method and constructor names its author, such as `Ada Lovelace +2`: by default the person who wrote
  most of its current lines, and `+2` for the two others who wrote some. Hover the row to see each
  author's line count. Lines you have not committed yet are not counted. The rows come from
  `git blame` of the text in the editor and need Git, like the change markers; without it, or outside
  a Git repository, there are no rows. Only names are shown, never email addresses. Blade and Twig
  files have none.
- **Two new settings** (0.8.0). `authorLens` ("Author lens", on by default) turns the rows on or off;
  turned off, the plugin runs no `git blame`. `authorLensMode` ("Author lens shows") is `lines`, the
  default, or `recent`, which names the author of the symbol's newest committed line.

## From 0.6.x

Nothing to do. Behaviour you may notice:

- **Git change markers** (0.7.0). The margin of a PHP, Blade or Twig file marks the lines that differ
  from `HEAD`: green for added lines, blue for modified lines and red where lines were deleted. The
  marks refresh when the editor takes focus, when its tab is shown and every 10 seconds. They need
  Git, which is optional: the plugin looks for it in `PATH` and in the folders where Git is usually
  installed. Without it the margin stays empty and the plugin log says so once, and again after a restart.

## From 0.5.x

Nothing to do. Behaviour you may notice:

- **DOMPurify** (0.5.1). 0.5.1 replaces the DOMPurify that renders hovers and documentation,
  3.4.17, with 3.5.1, which fixes two advisories. The editor never used the option they are in.
- **Twig templates** (0.6.0). A `.twig` file now opens in PHPantom's Twig editor, where it opened in
  Orca's editor before. To use Orca's editor for one, pick Source in the view toggle at the top
  right of the tab.

## From 0.4.x

Nothing to do. Behaviour you may notice:

- **Files changed on disk** (0.5.0). The plugin now tells PHPantom when PHP files, `composer.json`,
  `composer.lock` or `.phpantom.toml` change outside the editor. A package you add with
  `composer require`, `install` or `update` is known once Composer finishes, without
  `PHPantom: Restart language servers`. A folder you move or rename is reported as the files in it.
  To do that the plugin lists the project's files when PHPantom starts. On Linux the plugin watches
  each folder of the project except hidden ones, `node_modules`, and `vendor` and `storage` beside a
  `composer.json`, up to 10,000 per project, from the same pool of file watches other apps use; if it
  runs out it says so in the plugin log.

## From 0.3.x

The changes under [From 0.4.x](#from-04x) apply to you too. Behaviour you may notice, by the version
that brought it:

- **Code lenses** (0.4.0). PHP files gain a line above each class and method that counts its
  references. In a Laravel project a controller action also names the routes that reach it, and a
  model links to its factory, policy and migrations. A lens with one target opens it; one with
  several opens the peek. They add lines to every PHP file, so if you would rather not have them,
  turn the new `codeLenses` setting off. Blade files show none.
- **Blade in Orca's own editor** (0.3.2). The plugin ships Laravel's Blade grammar, so a
  `.blade.php` file keeps its colours in the Source view and in a client that can't run PHPantom's
  editor. Blade written inside an HTML tag is not coloured yet. See
  [Blade in Orca's own editor](../README.md#blade-in-orcas-own-editor).
- **The right-click menu** (0.3.1). In PHPantom's editor the context menu had no background, so the
  code showed through it. It now has Orca's popover background and a border. The item under the
  pointer takes Orca's accent colour, and so does the hovered row of the completion list.

## From 0.2.x

The changes under [From 0.3.x](#from-03x) apply to you too.

Since 0.2.1, the plugin writes a global PHPantom config that turns full colouring on, but only
right after it downloads PHPantom and only if you have no global config yet. The folder it
downloads to and the PHPantom version it downloads (1.1.0) are the same as in 0.2.0, so a copy that
0.2.0 downloaded is reused and the file is not written.

If 0.2.0 downloaded PHPantom for you and `~/.config/phpantom_lsp/.phpantom.toml` does not exist,
create it with these two lines, or add them to `.phpantom.toml` at a project's root.
[Colouring](../README.md#colouring) gives the path under `$XDG_CONFIG_HOME` and on Windows.

```toml
[semantic-tokens]
mode = "full"
```

Without them, PHPantom keeps its own `contextual` default, which marks only parameters, template
parameters, deprecated symbols and static member references.
