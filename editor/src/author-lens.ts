// The author row over each class and method: Git's blame of the live text and PHPantom's outline, drawn as a Monaco view zone above the code-lens row.
import type { GitBlame } from '../../src/protocol.ts';
import { isRecord } from '../../src/utils/json.ts';
import {
  authorRows,
  rowLabel,
  rowTooltip,
  type AuthorRow,
  type AuthorState,
} from './author-rows.ts';
import { BlameRefusedError } from './blame-refused.ts';
import type { LspBridge } from './bridge.ts';
import type { EditorContext } from './editor.ts';
import { BACKOFF_TICKS, MISSES_BEFORE_BACKOFF } from './git-gutter.ts';
import { isSymbolList, type LspSymbol } from './lsp-convert.ts';
import type { monaco } from './monaco.ts';

const AUTHOR_REFRESH_MS = 10_000;
/** The poll waits until the model has been still this long, so it does not blame text mid-word. */
const AUTHOR_QUIET_MS = 2000;
/**
 * Monaco orders view zones after one line by ordinal, lowest first (linesLayout.js). The code-lens
 * zone has none, so its afterColumn of 1073741824 stands in (viewZones.js); a lower one draws above it.
 */
const AUTHOR_ZONE_ORDINAL = 1_000_000;
/** Monaco's code-lens row: never shorter than 1.3 times its font, which is 90% of the editor's unless set. */
const MIN_LINE_HEIGHT_FACTOR = 1.3;
const DEFAULT_FONT_SCALE = 0.9;
const MIN_FONT_SIZE = 5;
const TAB = 9;
const SPACE = 32;

/** What the rows on screen were drawn from: the blame and outline of one model version. */
interface Drawn {
  blame: GitBlame;
  symbols: LspSymbol[];
}

interface Layout {
  height: number;
  fontSize: number;
  fontFamily: string;
  fontFeatureSettings: string;
  spaceWidth: number;
}

type Page = Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener' | 'createElement'>;

/** Columns the line's leading blanks take, a tab reaching the next stop. */
function indentColumns(text: string, tabSize: number): number {
  let columns = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index);
    if (code === TAB) columns += tabSize - (columns % tabSize);
    else if (code === SPACE) columns += 1;
    else return columns;
  }
  // A blank line has no first non-blank column; Monaco's lens starts at column 1 there.
  return 0;
}

function installAuthorLens(
  { editor, model, monaco: api }: EditorContext,
  bridge: Pick<LspBridge, 'gitBlame' | 'ask'>,
  page: Page = document
): {
  dispose: () => void;
  refresh: (options?: { full?: boolean }) => Promise<void>;
  setState: (state: AuthorState) => void;
} {
  const option = api.editor.EditorOption;
  // Off until the setting is read: someone who turned it off must not have Git run for it.
  let state: AuthorState = { mode: 'lines', on: false };
  let id: string | null = null;
  let drawn: Drawn | null = null;
  let zones: { id: string; zone: monaco.editor.IViewZone }[] = [];
  // Track each row's line through edits, as Monaco's own lenses do, for a relayout that re-reads afterLineNumber.
  const anchors = editor.createDecorationsCollection();
  let disposed = false;
  let refreshing = false;
  let again = false;
  // Bumped when the change token must not be trusted: a blame asked before then neither keeps its id nor draws.
  let epoch = 0;
  let changedAt = Number.NEGATIVE_INFINITY;
  // The model version when Git last could not finish a blame; the poll waits for another.
  let failedAt: number | null = null;
  // Answers in a row that drew nothing (no blame, or an empty outline), as the gutter counts its misses.
  let misses = 0;
  let idleTicks = 0;
  const abort = new AbortController();

  // Copied from Monaco's CodeLensContribution._getLayoutInfo and _updateLensStyle (codelensController.js).
  function layout(): Layout {
    const editorFont = editor.getOption(option.fontSize);
    const factor = Math.max(
      MIN_LINE_HEIGHT_FACTOR,
      editor.getOption(option.lineHeight) / editorFont
    );
    let fontSize = editor.getOption(option.codeLensFontSize);
    if (!fontSize || fontSize < MIN_FONT_SIZE) {
      // Monaco's `| 0`, which is Math.trunc for a positive size.
      fontSize = Math.trunc(editorFont * DEFAULT_FONT_SCALE);
    }
    // Monaco types this option as any.
    const fontInfo: unknown = editor.getOption(option.fontInfo);
    const info = isRecord(fontInfo) ? fontInfo : {};
    return {
      fontFamily: editor.getOption(option.codeLensFontFamily),
      fontFeatureSettings:
        typeof info.fontFeatureSettings === 'string' ? info.fontFeatureSettings : '',
      fontSize,
      height: Math.trunc(fontSize * factor),
      spaceWidth: typeof info.spaceWidth === 'number' ? info.spaceWidth : 0,
    };
  }

  function rowNode(row: AuthorRow, size: Layout): HTMLElement {
    const node = page.createElement('div');
    node.className = 'phpantom-author-lens';
    node.title = rowTooltip(row);
    node.style.fontSize = `${size.fontSize}px`;
    node.style.lineHeight = `${size.height}px`;
    node.style.fontFeatureSettings = size.fontFeatureSettings;
    if (size.fontFamily) node.style.fontFamily = size.fontFamily;
    // Monaco places a lens at its line's first non-blank column (codelensWidget.js, updatePosition).
    const indent = indentColumns(model.getLineContent(row.line), model.getOptions().tabSize);
    node.style.paddingLeft = `${indent * size.spaceWidth}px`;
    const icon = page.createElement('span');
    icon.className = 'codicon codicon-organization';
    // A string appended is a text node: a name is never read as markup.
    node.append(icon, rowLabel(row));
    return node;
  }

  /**
   * Runs `change` and scrolls back so the first visible line keeps its place, as Monaco's
   * StableEditorScrollState does around its lens zones (codelensController.js); that class is not public.
   */
  function keepingScroll(change: () => void): void {
    const scrollTop = editor.getScrollTop();
    const contentHeight = editor.getContentHeight();
    // At the top of the file, or while a scroll animates, Monaco leaves the scroll alone.
    const [visible] =
      scrollTop === 0 || editor.hasPendingScrollAnimation() ? [] : editor.getVisibleRanges();
    const line = visible?.startLineNumber;
    const delta = line === undefined ? 0 : scrollTop - editor.getTopForLineNumber(line);
    change();
    if (line === undefined) return;
    if (editor.getContentHeight() === contentHeight && editor.getScrollTop() === scrollTop) return;
    editor.setScrollTop(editor.getTopForLineNumber(line) + delta);
  }

  /**
   * Anchors each row on its whole declaration line. A non-empty range collapses when its line is
   * deleted, which is how a row whose symbol went away is found (Monaco's lenses do the same).
   */
  function anchor(ranges: monaco.IRange[]): void {
    anchors.set(
      ranges.map((range) => ({
        options: {
          description: 'phpantom-author-lens',
          stickiness: api.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
        range,
      }))
    );
  }

  /** Replaces every row with those of `source` in the current mode; no rows when there is nothing. */
  function draw(source: Drawn | null = drawn): void {
    const rows = source ? authorRows(source.symbols, source.blame, state.mode) : [];
    if (rows.length === 0 && zones.length === 0) return;
    const size = layout();
    keepingScroll(() => {
      replaceZones(rows, size);
    });
    anchor(
      rows.map((row) => new api.Range(row.line, 1, row.line, model.getLineMaxColumn(row.line)))
    );
  }

  function replaceZones(rows: AuthorRow[], size: Layout): void {
    editor.changeViewZones((accessor) => {
      for (const old of zones) accessor.removeZone(old.id);
      zones = rows.map((row) => {
        const zone: monaco.editor.IViewZone = {
          afterLineNumber: row.line - 1,
          domNode: rowNode(row, size),
          heightInPx: size.height,
          ordinal: AUTHOR_ZONE_ORDINAL,
          suppressMouseDown: true,
        };
        return { id: accessor.addZone(zone), zone };
      });
    });
  }

  function clear(): void {
    drawn = null;
    id = null;
    draw();
  }

  /** Asks now, or when the blame out now ends: that one may be dropped, its epoch passed. */
  function askSoon(): void {
    if (refreshing) again = true;
    else void run(false);
  }

  /** Draws from what is held when it is still about the model's text; otherwise asks again. */
  function redraw(): void {
    if (drawn?.blame.version === model.getVersionId()) draw();
    else askSoon();
  }

  /** An answer to a request made at `asked` that must not change anything any more. */
  const outdated = (asked: number): boolean => disposed || !state.on || asked !== epoch;

  /**
   * Git's and PHPantom's answers for the model as it is: what to draw, `clear` for no blame, or
   * null to keep the rows on screen. Only the two requests are caught: a refused or rate-limited
   * one keeps the rows until the next tick.
   */
  async function fetchRows(asked: number): Promise<Drawn | 'clear' | null> {
    const version = model.getVersionId();
    let next: Awaited<ReturnType<typeof bridge.gitBlame>>;
    try {
      next = await bridge.gitBlame(id);
    } catch (error) {
      // Git could not finish (a timeout, say): no poll asks again until something changes. A refusal is asked again on the next tick.
      if (!(error instanceof BlameRefusedError)) failedAt = version;
      return null;
    }
    failedAt = null;
    if (outdated(asked)) return null;
    if (next === null) return 'clear';
    // Detached: the next ask is for a full answer.
    if ('detached' in next) {
      id = null;
      return null;
    }
    let blame: GitBlame;
    if ('lines' in next) {
      // About text the model has left (-1 from the bridge): the rows stay as they are.
      if (next.version !== model.getVersionId()) return null;
      blame = next;
    } else if (drawn?.symbols.length === 0 && drawn.blame.version === model.getVersionId()) {
      // Unchanged over an empty outline, which PHPantom may send while it indexes: ask it alone again.
      ({ blame } = drawn);
    } else {
      return null;
    }
    let outline: unknown;
    try {
      outline = await bridge.ask('textDocument/documentSymbol', {}, abort.signal, {
        kind: 'background',
      });
    } catch {
      return null;
    }
    if (outdated(asked)) return null;
    if (!isSymbolList(outline) || model.getVersionId() !== blame.version) return null;
    return { blame, symbols: outline };
  }

  async function run(poll: boolean): Promise<void> {
    if (disposed || !state.on || page.hidden || refreshing) return;
    if (poll && (Date.now() - changedAt < AUTHOR_QUIET_MS || failedAt === model.getVersionId())) {
      return;
    }
    refreshing = true;
    try {
      const found = await fetchRows(epoch);
      if (found === 'clear') {
        misses += 1;
        clear();
      } else if (found !== null) {
        misses = found.symbols.length > 0 ? 0 : misses + 1;
        draw(found);
        // Kept only once drawn: an id for an answer that was dropped would make the next one "unchanged".
        drawn = found;
        ({ id } = found.blame);
      }
    } catch (error) {
      // oxlint-disable-next-line eslint/no-console -- last resort for rows that failed to draw: Orca copies a frame's console errors into orca plugin logs
      console.error('PHPantom author lens failed to draw', error);
    } finally {
      refreshing = false;
      if (again) {
        again = false;
        void run(false);
      }
    }
  }

  /** An edit, focus, a shown tab or ready: the poll asks at its full rate again, and after a failure. */
  function wake(): void {
    failedAt = null;
    misses = 0;
    idleTicks = 0;
  }

  async function refresh(options: { full?: boolean } = {}): Promise<void> {
    wake();
    if (options.full === true) {
      // Ready, perhaps from a new worker whose revisions start again: an old id could falsely match.
      id = null;
      epoch += 1;
      if (refreshing) {
        again = true;
        return;
      }
    }
    await run(false);
  }

  const changed = model.onDidChangeContent(() => {
    changedAt = Date.now();
    wake();
    // An edit, handled as Monaco's lens controller does (codelensController.js):
    // A row goes when its line was deleted or another row holds that line; one whose line moved is laid out again.
    const kept: { entry: (typeof zones)[number]; range: monaco.IRange }[] = [];
    const gone: (typeof zones)[number][] = [];
    const moved: (typeof zones)[number][] = [];
    const lines = new Set<number>();
    for (const [index, entry] of zones.entries()) {
      const range = anchors.getRange(index);
      if (range === null || range.isEmpty() || lines.has(range.startLineNumber)) {
        gone.push(entry);
        continue;
      }
      lines.add(range.startLineNumber);
      kept.push({ entry, range });
      if (entry.zone.afterLineNumber !== range.startLineNumber - 1) {
        entry.zone.afterLineNumber = range.startLineNumber - 1;
        moved.push(entry);
      }
    }
    if (gone.length === 0 && moved.length === 0) return;
    keepingScroll(() => {
      editor.changeViewZones((accessor) => {
        for (const entry of gone) accessor.removeZone(entry.id);
        for (const entry of moved) accessor.layoutZone(entry.id);
      });
    });
    if (gone.length === 0) return;
    zones = kept.map(({ entry }) => entry);
    anchor(kept.map(({ range }) => range));
  });
  const configured = editor.onDidChangeConfiguration((event) => {
    if (
      zones.length > 0 &&
      [
        option.fontInfo,
        option.fontSize,
        option.lineHeight,
        option.codeLensFontSize,
        option.codeLensFontFamily,
      ].some((changedOption) => event.hasChanged(changedOption))
    ) {
      redraw();
    }
  });
  const poll = setInterval(() => {
    // A file that keeps drawing nothing (no repository, untracked, no symbols) is asked about once a minute.
    if (misses >= MISSES_BEFORE_BACKOFF && ++idleTicks < BACKOFF_TICKS) return;
    idleTicks = 0;
    void run(true);
  }, AUTHOR_REFRESH_MS);
  const shown = (): void => {
    if (!page.hidden) void refresh();
  };
  page.addEventListener('visibilitychange', shown);
  const focus = editor.onDidFocusEditorWidget(() => {
    void refresh();
  });

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort();
      clearInterval(poll);
      page.removeEventListener('visibilitychange', shown);
      changed.dispose();
      configured.dispose();
      focus.dispose();
      clear();
      anchors.clear();
    },
    refresh,
    setState(next) {
      const previous = state;
      state = next;
      if (disposed || (previous.on === next.on && previous.mode === next.mode)) return;
      if (!next.on) {
        clear();
        epoch += 1;
      } else if (previous.on) {
        redraw();
      } else {
        askSoon();
      }
    },
  };
}

export { AUTHOR_QUIET_MS, AUTHOR_REFRESH_MS, AUTHOR_ZONE_ORDINAL, installAuthorLens };
