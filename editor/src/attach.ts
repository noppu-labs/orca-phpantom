// The Monaco side of the bridge: the model as a DocumentSource, and what the person sees (markers, reveals, notes, the language features) from what the worker says.

import type { AttachStatus } from '../../src/protocol.ts';
import { LspBridge, type DocumentSource } from './modules/bridge/bridge.ts';
import { installAuthorLens } from './modules/git/author-lens.ts';
import type { AuthorState } from './modules/git/author-rows.ts';
import { watchAuthorLens } from './modules/git/author-setting.ts';
import { installGitGutter } from './modules/git/git-gutter.ts';
import { watchCodeLenses } from './modules/language/code-lenses/setting.ts';
import { showDiagnostics } from './modules/language/diagnostics/provider.ts';
import { registerEditingProviders } from './modules/language/editing.ts';
import { fromLspRange, toLspContentChange } from './modules/language/lsp/lsp-convert.ts';
import { installOpener } from './modules/language/navigation/navigation.ts';
import { outlineCutNote } from './modules/language/outline/outline-note.ts';
import { registerReadingProviders } from './modules/language/reading.ts';
import type { EditorContext } from './platform/monaco/editor-context.ts';
import { lineDiff } from './platform/monaco/monaco.ts';
import { frameHost } from './platform/orca/frame-host.ts';
import { clearNote, showNote } from './platform/page/notes.ts';

// oxlint-disable-next-line import/no-unassigned-import -- esbuild bundles the author rows' styles with the editor.
import './modules/git/author-lens.css';
// oxlint-disable-next-line import/no-unassigned-import -- esbuild bundles the margin styles with the editor.
import './modules/git/git-gutter.css';

const NOTE = 'phpantom-attach';
const BUSY_NOTE = 'phpantom-busy';
const BUSY_TEXT =
  'Orca is limiting how often PHPantom can answer right now. Try again in a moment.';
const BUSY_NOTE_MS = 6000;

function modelSource(ctx: EditorContext): DocumentSource {
  const { model, language } = ctx;
  return {
    getLength: () => model.getValueLength(),
    // The model's own text, not the BOM-keeping one Orca saves: Monaco's change positions are against it.
    getText: () => model.getValue(),
    getVersion: () => model.getVersionId(),
    language,
    onChanges: (listener) =>
      model.onDidChangeContent((event) => {
        listener(
          event.changes.map((change) => ({
            ...toLspContentChange(change),
            rangeLength: change.rangeLength,
          })),
          // A line-ending switch rewrites every line: send it whole, as setValue.
          event.isFlush || event.isEolChange
        );
      }),
  };
}

function showStatus(status: AttachStatus): void {
  switch (status.state) {
    case 'ready': {
      clearNote(NOTE);
      break;
    }
    case 'single-file': {
      showNote(
        'info',
        "PHPantom couldn't tell which file this is, so only highlighting is on. It will try again after you save.",
        NOTE
      );
      break;
    }
    case 'remote': {
      showNote(
        'info',
        `This file is on ${status.host}. PHPantom runs on this computer only, so only highlighting is on.`,
        NOTE
      );
      break;
    }
    case 'error': {
      showNote('warning', status.message, NOTE);
      break;
    }
    case 'pending': {
      break;
    }
    default: {
      break;
    }
  }
}

function attachLanguageServer(ctx: EditorContext): LspBridge {
  const { editor, docId } = ctx;
  const bridge = new LspBridge(frameHost(), modelSource(ctx), { docId });
  showDiagnostics(ctx, bridge);
  // One for the frame: the outline provider and the author rows both ask for the outline.
  const noteOutlineCut = outlineCutNote();
  // Why off first: the setting is read after the editor exists, and a tab whose owner turned lenses off must not show them until then.
  editor.updateOptions({ codeLens: false });
  const lensSetting = watchCodeLenses((wanted) => {
    editor.updateOptions({ codeLens: wanted });
  }, orca.settings);
  // Registered anew on each attach: a new server can say it supports something else.
  const providers: { dispose: () => void }[] = [];
  const unregister = (): void => {
    for (const registered of providers.splice(0)) registered.dispose();
  };
  // Each on its own: a failure in one set leaves the others working.
  const register = (what: string, run: () => { dispose: () => void }): void => {
    try {
      providers.push(run());
    } catch (error) {
      // oxlint-disable-next-line eslint/no-console -- last resort for a provider that failed to register: Orca copies a frame's console errors into orca plugin logs
      console.error(`PHPantom ${what} failed to register`, error);
    }
  };
  // Held apart from the providers: a restart re-fires ready for the same file, and the marks and their baseline id should stay.
  let gutter: { uri: string; dispose: () => void; refresh: () => Promise<void> } | null = null;
  const dropGutter = (): void => {
    gutter?.dispose();
    gutter = null;
  };
  // The author rows, PHP only (Blade and Twig have almost no outline), held like the gutter. The setting can be read before ready.
  let authorState: AuthorState | null = null;
  let authors: (ReturnType<typeof installAuthorLens> & { uri: string }) | null = null;
  const dropAuthors = (): void => {
    authors?.dispose();
    authors = null;
  };
  const authorSetting =
    ctx.language === 'php'
      ? watchAuthorLens((state) => {
          authorState = state;
          authors?.setState(state);
        }, orca.settings)
      : null;
  const showAuthors = (uri: string): void => {
    if (ctx.language !== 'php') return;
    if (authors?.uri === uri) {
      void authors.refresh({ full: true });
      return;
    }
    dropAuthors();
    try {
      authors = { uri, ...installAuthorLens(ctx, bridge, noteOutlineCut) };
      if (authorState) authors.setState(authorState);
    } catch (error) {
      // oxlint-disable-next-line eslint/no-console -- last resort for an author lens that failed to install: Orca copies a frame's console errors into orca plugin logs
      console.error('PHPantom author lens failed to register', error);
    }
  };
  bridge.onReady((status) => {
    ctx.nameModel(status.uri);
    unregister();
    if (gutter?.uri === status.uri) {
      // A request in the gap before this ready was answered detached; ask now rather than at the next tick.
      void gutter.refresh();
    } else {
      dropGutter();
      try {
        gutter = { uri: status.uri, ...installGitGutter(ctx, bridge, lineDiff) };
      } catch (error) {
        // oxlint-disable-next-line eslint/no-console -- last resort for a gutter that failed to install: Orca copies a frame's console errors into orca plugin logs
        console.error('PHPantom Git gutter failed to register', error);
      }
    }
    showAuthors(status.uri);
    register('language features', () =>
      registerReadingProviders(ctx, bridge, status.capabilities, noteOutlineCut)
    );
    register('navigation and edits', () =>
      registerEditingProviders(ctx, bridge, status.capabilities)
    );
    register('editor opener', () => installOpener(ctx, bridge));
  });
  // Only for something the person asked for: passive requests Orca holds back are dropped quietly.
  let busyTimer: ReturnType<typeof setTimeout> | undefined;
  bridge.onBusy(() => {
    showNote('info', BUSY_TEXT, BUSY_NOTE);
    clearTimeout(busyTimer);
    busyTimer = setTimeout(() => {
      clearNote(BUSY_NOTE);
    }, BUSY_NOTE_MS);
  });
  bridge.onReveal((range) => {
    const target = fromLspRange(range);
    editor.setSelection(target);
    editor.revealRangeInCenter(target);
  });
  bridge.onStatus((status) => {
    // Why unregister: colouring from a server that no longer has this document would stay on screen.
    if (status.state !== 'ready') {
      unregister();
      dropGutter();
      dropAuthors();
      ctx.nameModel(null);
    }
    showStatus(status);
  });
  window.addEventListener(
    'pagehide',
    () => {
      unregister();
      dropGutter();
      dropAuthors();
      authorSetting?.dispose();
      lensSetting.dispose();
      bridge.dispose();
    },
    { once: true }
  );
  bridge.attach().catch((error: unknown) => {
    // oxlint-disable-next-line eslint/no-console -- last resort for a failed attach: Orca copies a frame's console errors into orca plugin logs
    console.error('PHPantom attach failed', error);
  });
  return bridge;
}

export { attachLanguageServer };
