# Git gutter hand checklist (not run)

Use a Git repository in a local workspace with the plugin installed. `HEAD` must hold at least one
PHP file you can edit. These steps need a person: the restart command and the tab switch have no
CLI, and the editor frame's Monaco is not reachable from the worker's tests. Each step takes about
a minute.

1. Marks. Edit a tracked PHP file: add a line, change a line and delete a line. The margin shows
   green, blue and red marks within a second of the last keystroke. Undo the edits: the marks go.
2. Restart. Open a modified PHP file so that it shows marks, then run
   `PHPantom: Restart language servers`. The marks stay and do not flicker while the tab attaches
   again. Only a tab whose status is not `ready` loses them.
3. Hidden tab. Open a modified PHP file and switch to another tab, so the file is in a background
   tab. In a terminal, commit the file (`git commit -am smoke`). Switch back to the tab. The marks
   clear at once, without waiting for the next 10-second refresh.
4. Missing Git. Start Orca with a `PATH` that has no Git folder, for example
   `env PATH=/nonexistent /Applications/Orca.app/Contents/MacOS/Orca` (use the path of your own
   install), on a machine where Git is not in `/usr/bin`, `/usr/local/bin`, `/opt/homebrew/bin` or
   `/opt/local/bin` either. Open a modified PHP file. The margin stays empty, and
   `orca plugin logs noppu-labs.phpantom` holds one line, `Git not found in PATH or the usual
   folders; the Git gutter and author rows stay empty.`, however long the tab stays open. Running
   `PHPantom: Restart language servers` looks again and, with Git still missing, logs the line once
   more. A Mac with Git in `/usr/bin` finds it, so there the log has no such line.
5. Outside Git. Open a PHP file in a folder with no repository. The margin stays empty and the log
   has no error.
