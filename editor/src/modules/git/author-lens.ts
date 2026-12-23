// The author row over each class and method: Git's blame of the live text and PHPantom's outline, drawn as a Monaco view zone above the code-lens row.

import type { GitBlame } from '../../../../src/protocol.ts';
import { isRecord } from '../../../../src/utils/json.ts';
import type { EditorContext } from '../../platform/monaco/editor-context.ts';
import type { monaco } from '../../platform/monaco/monaco.ts';
import { BlameRefusedError } from '../bridge/blame-refused.ts';
import type { LspBridge } from '../bridge/bridge.ts';
import { outlineSymbols, type LspSymbol } from '../language/lsp/lsp-convert.ts';
import { noteOutlineCut } from '../language/outline/outline-note.ts';
import {
  authorRows,
  rowLabel,
  rowTooltip,
  type AuthorRow,
  type AuthorState,
} from './author-rows.ts';
import { BACKOFF_TICKS, MISSES_BEFORE_BACKOFF } from './git-gutter.ts';

const AUTHOR_REFRESH_MS = 10_000;
/** The poll waits until the model has been still this long, so it does not blame text mid-word. */
const AUTHOR_QUIET_MS = 2000;
/**
 * Monaco orders zones after one line by ordinal, lowest first. The code-lens zone has none, so its
 * afterColumn of 1073741824 (codelensWidget.js) stands in; a lower ordinal draws above it.
 */
const AUTHOR_ZONE_ORDINAL = 1_000_000;
/** Monaco's code-lens row: never shorter than 1.3 times its font, which is 90% of the editor's unless set. */
const MIN_LINE_HEIGHT_FACTOR = 1.3;
const DEFAULT_FONT_SCALE = 0.9;
const MIN_FONT_SIZE = 5;
const TAB = 9;
const SPACE = 32;
/** How long the pointer rests on a row before its tooltip shows, about what a browser waits for a title. */
const TIP_DELAY_MS = 500;
/** The tooltip's gap from the pointer, so the cursor does not cover its first line. */
const TIP_OFFSET_PX = 16;
const TIP_ID = 'phpantom.authorLens.tip';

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

interface ZoneEntry {
  id: string;
  zone: monaco.editor.IViewZone;
  tip: string;
}

interface Point {
  top: number;
  left: number;
}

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
  bridge: Pick<LspBridge, 'gitBlame' | 'askDetailed'>,
  page: Page = document
): {
  dispose: () => void;
  refresh: (options?: { full?: boolean }) => Promise<void>;
  setState: (state: AuthorState) => void;
} {
  const option = api.editor.EditorOption;
  // Off until the setting is read: someone who turned it off must not have Git run for it.
  let state: AuthorState = { mode: 'lines', on: false };
  // The token of the rows drawn, and the last full blame of the model's text, which may not be drawn yet.
  let id: string | null = null;
  let full: GitBlame | null = null;
  let drawn: Drawn | null = null;
  let zones: ZoneEntry[] = [];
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
  // Answers of no blame in a row, as the gutter counts its misses.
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

  // Monaco places a lens at its line's first non-blank column (codelensWidget.js, updatePosition).
  function indent(node: HTMLElement, line: number, spaceWidth: number): void {
    const columns = indentColumns(model.getLineContent(line), model.getOptions().tabSize);
    const padding = `${columns * spaceWidth}px`;
    if (node.style.paddingLeft !== padding) node.style.paddingLeft = padding;
  }

  function style(node: HTMLElement, line: number, size: Layout): void {
    node.style.fontSize = `${size.fontSize}px`;
    node.style.lineHeight = `${size.height}px`;
    node.style.fontFeatureSettings = size.fontFeatureSettings;
    node.style.fontFamily = size.fontFamily;
    indent(node, line, size.spaceWidth);
  }

  function rowNode(row: AuthorRow, size: Layout): HTMLElement {
    const node = page.createElement('div');
    node.className = 'phpantom-author-lens';
    style(node, row.line, size);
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
    hideTip();
    // Every node is built before Monaco is touched, so a row that fails leaves the old zones as they were.
    const built = rows.map((row) => ({
      tip: rowTooltip(row),
      zone: {
        afterLineNumber: row.line - 1,
        domNode: rowNode(row, size),
        heightInPx: size.height,
        ordinal: AUTHOR_ZONE_ORDINAL,
        suppressMouseDown: true,
      },
    }));
    editor.changeViewZones((accessor) => {
      for (const old of zones) accessor.removeZone(old.id);
      zones = built.map(({ tip, zone }) => ({ id: accessor.addZone(zone), tip, zone }));
    });
  }

  /** A font or line height change: the rows take the lens row's new size without a new blame. */
  function restyle(): void {
    if (zones.length === 0) return;
    const size = layout();
    hideTip();
    keepingScroll(() => {
      editor.changeViewZones((accessor) => {
        for (const { id: zoneId, zone } of zones) {
          zone.heightInPx = size.height;
          style(zone.domNode, zone.afterLineNumber + 1, size);
          accessor.layoutZone(zoneId);
        }
      });
    });
  }

  // The row's tooltip, in an overlay widget above every layer. A view zone sits under the line layer, so a title on its node never shows.
  // Monaco still names the zone under the pointer (CONTENT_VIEW_ZONE), which is what shows and hides this.
  const tip = page.createElement('div');
  tip.className = 'phpantom-author-tip';
  tip.style.display = 'none';
  let tipAt: Point | null = null;
  // The zone whose tooltip shows or is about to, and where the pointer last was over it.
  let tipZone: string | null = null;
  let pointer: Point = { left: 0, top: 0 };
  let tipTimer: ReturnType<typeof setTimeout> | undefined;
  const tipWidget: monaco.editor.IOverlayWidget = {
    getDomNode: () => tip,
    getId: () => TIP_ID,
    getPosition: () => (tipAt === null ? null : { preference: tipAt }),
  };
  editor.addOverlayWidget(tipWidget);

  function hideTip(): void {
    clearTimeout(tipTimer);
    tipTimer = undefined;
    tipZone = null;
    if (tipAt === null) return;
    tipAt = null;
    tip.style.display = 'none';
    editor.layoutOverlayWidget(tipWidget);
  }

  function showTip(text: string): void {
    const { height, width } = editor.getLayoutInfo();
    tip.textContent = text;
    tip.style.maxHeight = `${height}px`;
    tip.style.display = '';
    const below = pointer.top + TIP_OFFSET_PX;
    const top =
      below + tip.offsetHeight > height ? pointer.top - TIP_OFFSET_PX - tip.offsetHeight : below;
    tipAt = {
      left: Math.max(0, Math.min(pointer.left, width - tip.offsetWidth)),
      top: Math.max(0, top),
    };
    editor.layoutOverlayWidget(tipWidget);
  }

  function hovered(event: monaco.editor.IEditorMouseEvent): void {
    const { target } = event;
    const entry =
      target.type === api.editor.MouseTargetType.CONTENT_VIEW_ZONE
        ? zones.find((zone) => zone.id === target.detail.viewZoneId)
        : undefined;
    const box = editor.getDomNode()?.getBoundingClientRect();
    if (entry === undefined || box === undefined) {
      hideTip();
      return;
    }
    pointer = {
      left: event.event.browserEvent.clientX - box.left,
      top: event.event.browserEvent.clientY - box.top,
    };
    if (tipZone === entry.id) return;
    if (tipAt === null) {
      clearTimeout(tipTimer);
      tipZone = entry.id;
      tipTimer = setTimeout(() => {
        tipTimer = undefined;
        showTip(entry.tip);
      }, TIP_DELAY_MS);
      return;
    }
    // From one row's tooltip straight onto another row: switch at once, as a browser does for titles.
    tipZone = entry.id;
    showTip(entry.tip);
  }

  function clear(): void {
    drawn = null;
    id = null;
    full = null;
    draw();
  }

  /** Asks now, or once the blame in flight ends, since that one may be dropped as outdated. */
  function askSoon(): void {
    if (refreshing) again = true;
    else void run(false);
  }

  function redraw(): void {
    if (drawn?.blame.version === model.getVersionId()) draw();
    else askSoon();
  }

  const outdated = (asked: number): boolean => disposed || !state.on || asked !== epoch;

  /** PHPantom's outline, checked, or null when it failed or the turn that asked is over; notes when the worker cut it. */
  async function askOutline(asked: number): Promise<LspSymbol[] | null> {
    let answer: Awaited<ReturnType<LspBridge['askDetailed']>>;
    try {
      answer = await bridge.askDetailed('textDocument/documentSymbol', {}, abort.signal, {
        kind: 'background',
      });
    } catch {
      return null;
    }
    if (outdated(asked) || !answer) return null;
    noteOutlineCut(answer.truncated);
    return outlineSymbols(answer.result);
  }

  /**
   * Only the two requests are caught: a blame Git could not finish keeps the rows until the text
   * changes or the tab is focused or shown; a refused blame or a failed outline, until the next tick.
   */
  async function fetchRows(asked: number): Promise<Drawn | 'clear' | null> {
    const version = model.getVersionId();
    // A full blame of this text that was never drawn (its outline failed) is the one to ask about.
    const previous = full?.version === version ? full.id : id;
    let next: Awaited<ReturnType<typeof bridge.gitBlame>>;
    try {
      next = await bridge.gitBlame(previous);
    } catch (error) {
      if (!(error instanceof BlameRefusedError)) failedAt = version;
      return null;
    }
    failedAt = null;
    if (outdated(asked)) return null;
    if (next === null) return 'clear';
    // Detached: the next ask is for a full answer.
    if ('detached' in next) {
      id = null;
      full = null;
      return null;
    }
    let blame: GitBlame;
    if ('lines' in next) {
      // About text the model has left (-1 from the bridge): the rows stay as they are.
      if (next.version !== model.getVersionId()) return null;
      blame = next;
      full = next;
    } else if (
      next.id === full?.id &&
      full.version === model.getVersionId() &&
      (drawn?.blame !== full || drawn.symbols.length === 0)
    ) {
      // Unchanged, over an outline that failed or came back empty, as PHPantom's may while it indexes: ask it alone again.
      blame = full;
    } else {
      return null;
    }
    const symbols = await askOutline(asked);
    if (!symbols || model.getVersionId() !== blame.version) return null;
    return { blame, symbols };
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
        // An empty outline counts as a miss, so a file with no symbols is asked about less often.
        misses = found.symbols.length === 0 ? misses + 1 : 0;
        draw(found);
        drawn = found;
        ({ id } = found.blame);
      }
    } catch (error) {
      // A blame whose rows failed to draw is not asked about as unchanged.
      full = null;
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
      full = null;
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
    hideTip();
    wake();
    // As in Monaco's lens controller (codelensController.js): a row goes when its line was deleted or another row holds that line; one whose line moved is laid out again.
    const kept: { entry: ZoneEntry; range: monaco.IRange }[] = [];
    const gone: ZoneEntry[] = [];
    const moved: ZoneEntry[] = [];
    const lines = new Set<number>();
    const { spaceWidth } = zones.length > 0 ? layout() : { spaceWidth: 0 };
    for (const [index, entry] of zones.entries()) {
      const range = anchors.getRange(index);
      if (range === null || range.isEmpty() || lines.has(range.startLineNumber)) {
        gone.push(entry);
        continue;
      }
      lines.add(range.startLineNumber);
      kept.push({ entry, range });
      // A re-indented line moves its row with it.
      indent(entry.zone.domNode, range.startLineNumber, spaceWidth);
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
      restyle();
    }
  });
  const poll = setInterval(() => {
    // A file that keeps having no blame (no repository, untracked) is asked about once a minute.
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
  const mouse = [
    editor.onMouseMove(hovered),
    editor.onMouseLeave(hideTip),
    editor.onMouseDown(hideTip),
    editor.onDidScrollChange(hideTip),
  ];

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
      for (const listener of mouse) listener.dispose();
      clear();
      hideTip();
      editor.removeOverlayWidget(tipWidget);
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

export { AUTHOR_QUIET_MS, AUTHOR_REFRESH_MS, AUTHOR_ZONE_ORDINAL, TIP_DELAY_MS, installAuthorLens };
