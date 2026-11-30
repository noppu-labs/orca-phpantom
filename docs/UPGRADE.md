# Upgrading

Every version from 0.2.0 to 0.4.0 needs Orca 1.4.259 or newer and PHPantom 1.1.0 or newer, and
has the same commands. The settings are the same too, except that 0.4.0 adds `codeLenses`. If you
are more than one version behind, read each section from yours up.

## From 0.3.x

Nothing to do. Behaviour you may notice, by the version that brought it:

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
