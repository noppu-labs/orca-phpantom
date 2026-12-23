import type { EditorContext } from '../../platform/monaco/editor-context.ts';
import type { LineChange, lineDiff } from '../../platform/monaco/monaco.ts';
import type { LspBridge } from '../bridge/bridge.ts';

const REFRESH_MS = 10_000;
/** Consecutive answers of null (no baseline) after which the poll slows down. */
const MISSES_BEFORE_BACKOFF = 3;
/** While slowed down, the poll sends on every this-many-th tick: about once a minute. */
const BACKOFF_TICKS = 6;
const EDIT_DELAY_MS = 160;

type MarkKind = 'added' | 'modified' | 'deleted' | 'deleted-after';
interface Mark {
  from: number;
  to: number;
  kind: MarkKind;
}

function gutterRanges(change: LineChange, lineCount: number): Mark[] {
  const first = change.modified.startLineNumber;
  const end = change.modified.endLineNumberExclusive;
  const removed = change.original.endLineNumberExclusive - change.original.startLineNumber;
  if (first === end) {
    const line = Math.min(first, lineCount);
    return [
      {
        from: line,
        kind: first > line ? ('deleted-after' as const) : ('deleted' as const),
        to: line,
      },
    ];
  }
  const split = Math.min(first + removed, end);
  return [
    ...(first < split ? [{ from: first, kind: 'modified' as const, to: split - 1 }] : []),
    ...(split < end ? [{ from: split, kind: 'added' as const, to: end - 1 }] : []),
  ];
}

function installGitGutter(
  { editor, model, monaco }: EditorContext,
  bridge: Pick<LspBridge, 'gitBaseline'>,
  computeDiff: typeof lineDiff,
  page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> = document
): { dispose: () => void; refresh: () => Promise<void> } {
  const marks = editor.createDecorationsCollection();
  const original = monaco.editor.createModel('', 'plaintext');
  let id: string | null = null;
  let disposed = false;
  let refreshing = false;
  let generation = 0;
  let misses = 0;
  let idleTicks = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const add = (
    from: number,
    to: number,
    kind: MarkKind
  ): Parameters<typeof marks.set>[0][number] => ({
    options: { linesDecorationsClassName: `git-gutter-${kind}` },
    range: new monaco.Range(from, 1, to, 1),
  });
  async function render(version: number): Promise<void> {
    if (original.getValueLength() === 0 || model.getValueLength() === 0) {
      const count = model.getLineCount();
      const last = count > 1 && model.getLineMaxColumn(count) === 1 ? count - 1 : count;
      if (model.getValueLength() > 0) marks.set([add(1, last, 'added')]);
      else if (original.getValueLength() > 0) marks.set([add(1, 1, 'deleted')]);
      else marks.clear();
      return;
    }
    const diff = await computeDiff(original.uri, model.uri);
    if (generation !== version || disposed) return;
    const decorations = (diff?.quitEarly === true ? [] : (diff?.changes ?? [])).flatMap((change) =>
      gutterRanges(change, model.getLineCount()).map(({ from, to, kind }) => add(from, to, kind))
    );
    marks.set(decorations);
  }
  function schedule(): void {
    generation++;
    const version = generation;
    clearTimeout(timer);
    if (id === null) {
      marks.clear();
      return;
    }
    timer = setTimeout(() => {
      void render(version).catch((error: unknown) => {
        // Why only a live render: a diff cut off by dispose or by a newer edit fails for that reason, not as a fault.
        if (disposed || generation !== version) return;
        // oxlint-disable-next-line eslint/no-console -- last resort for a failed diff: Orca copies a frame's console errors into orca plugin logs
        console.error('PHPantom Git gutter diff failed', error);
        marks.clear();
      });
    }, EDIT_DELAY_MS);
  }
  async function refresh(): Promise<void> {
    if (disposed || refreshing || page.hidden) return;
    refreshing = true;
    idleTicks = 0;
    try {
      const next = await bridge.gitBaseline(id);
      // Detached is the worker between sessions, as after a restart: keep the marks, as for a refused request.
      if (next !== null && 'detached' in next) return;
      misses = next === null ? misses + 1 : 0;
      if (disposed || (next?.id ?? null) === id) return;
      id = next?.id ?? null;
      original.setValue(next?.text ?? '');
      schedule();
    } catch {
      // A frame request can be rate-limited. Retry on the next visible tick.
    } finally {
      refreshing = false;
    }
  }
  const changed = model.onDidChangeContent(schedule);
  const poll = setInterval(() => {
    if (misses >= MISSES_BEFORE_BACKOFF && ++idleTicks < BACKOFF_TICKS) return;
    void refresh();
  }, REFRESH_MS);
  const shown = (): void => {
    if (!page.hidden) void refresh();
  };
  page.addEventListener('visibilitychange', shown);
  const focus = editor.onDidFocusEditorWidget(() => {
    void refresh();
  });
  void refresh();
  return {
    dispose() {
      disposed = true;
      clearTimeout(timer);
      clearInterval(poll);
      page.removeEventListener('visibilitychange', shown);
      changed.dispose();
      focus.dispose();
      marks.clear();
      original.dispose();
    },
    refresh,
  };
}

export {
  BACKOFF_TICKS,
  EDIT_DELAY_MS,
  gutterRanges,
  installGitGutter,
  MISSES_BEFORE_BACKOFF,
  REFRESH_MS,
};
