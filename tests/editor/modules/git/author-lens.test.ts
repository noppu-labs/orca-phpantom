import { mock } from 'node:test';

import { afterEach, assert, test } from 'orca/testing';

import { BlameRefusedError } from '../../../../editor/src/modules/bridge/blame-refused.ts';
import {
  AUTHOR_QUIET_MS,
  AUTHOR_REFRESH_MS,
  AUTHOR_ZONE_ORDINAL,
  TIP_DELAY_MS,
  installAuthorLens,
} from '../../../../editor/src/modules/git/author-lens.ts';
import {
  BACKOFF_TICKS,
  MISSES_BEFORE_BACKOFF,
} from '../../../../editor/src/modules/git/git-gutter.ts';
import { outlineCutNote } from '../../../../editor/src/modules/language/outline/outline-note.ts';
import { STALE_VERSION } from '../../../../src/constants/blame.ts';
import type { GitBlame } from '../../../../src/protocol.ts';
import { withNotes } from '../../../helpers/notes.ts';

/** Monaco's code-lens zone has no ordinal, so its afterColumn orders it (codelensWidget.js). */
const LENS_ZONE_AFTER_COLUMN = 1_073_741_824;
const LINE_PX = 21;
/** Monaco's MouseTargetType: text and a view zone in the content area. */
const CONTENT_TEXT = 6;
const CONTENT_VIEW_ZONE = 8;
const EDITOR_BOX = { left: 100, top: 50 };
const EDITOR_SIZE = { height: 400, width: 600 };
const TIP_SIZE = { height: 40, width: 200 };

const TEXT = ['<?php', 'class A', '{', '    function f()', '    {', '    }', '}'];
const range = (from: number, to: number) => ({
  end: { character: 0, line: to },
  start: { character: 0, line: from },
});
const OUTLINE = [
  {
    children: [{ kind: 6, name: 'f', range: range(3, 5), selectionRange: range(3, 3) }],
    kind: 5,
    name: 'A',
    range: range(1, 6),
    selectionRange: range(1, 1),
  },
];

type Answer = GitBlame | { id: string } | { detached: true } | null;
interface Element {
  children: (Element | string)[];
  className: string;
  style: Record<string, string>;
  tag: string;
  readonly text: string;
  textContent: string;
  readonly offsetHeight: number;
  readonly offsetWidth: number;
  append: (...items: (Element | string)[]) => void;
}

/** A DOM element that keeps what is set on it and appended to it, strings as text nodes; assigning innerHTML fails the test. */
function element(tag: string): Element {
  const node = {
    children: [] as (Element | string)[],
    className: '',
    style: {} as Record<string, string>,
    tag,
    offsetHeight: TIP_SIZE.height,
    offsetWidth: TIP_SIZE.width,
    append(...items: (Element | string)[]) {
      node.children.push(...items);
    },
    get text(): string {
      return node.children
        .map((child) => (typeof child === 'string' ? child : child.text))
        .join('');
    },
    get textContent(): string {
      return node.text;
    },
    set textContent(value: string) {
      node.children = [value];
    },
    get innerHTML(): string {
      return '';
    },
    set innerHTML(_value: string) {
      throw new Error('innerHTML was assigned');
    },
  };
  return node;
}

interface Fixture {
  blame: (id?: string, version?: number) => GitBlame;
  edit: () => void;
  model: { version: number };
}

interface Zone {
  afterLineNumber: number;
  ordinal?: number;
  heightInPx?: number;
  suppressMouseDown?: boolean;
  domNode: Element;
}

/** The author lens against plain fakes; time is the test's, through mock timers. */
function lens(
  answers: (call: number, it: Fixture) => Answer | Error | Promise<Answer>,
  options: {
    authors?: string[];
    failDraw?: { on: boolean };
    outline?: (it: Fixture) => unknown;
    start?: boolean;
    truncated?: number;
  } = {}
) {
  const authors = options.authors ?? ['Ada', 'Bob'];
  const log = {
    asked: [] as { method: string; kind: unknown }[],
    calls: 0,
    changes: 0,
    laidOut: [] as string[],
    previous: [] as (string | null)[],
  };
  // A fake viewport: lines of 21px, each pushed down by the zones above it; the view's first line is set by the test.
  const view = { firstLine: 1, scrollTop: 0, scrolledTo: [] as number[] };
  const zones = new Map<string, Zone>();
  let nextZone = 0;
  const listeners = new Set<() => void>();
  const focusListeners = new Set<() => void>();
  const contentListeners = new Set<() => void>();
  const configListeners = new Set<(event: { hasChanged: (option: string) => boolean }) => void>();
  interface MouseEvent {
    event: { browserEvent: { clientX: number; clientY: number } };
    target: { type: number; detail?: { viewZoneId: string } };
  }
  const mouse = {
    down: new Set<() => void>(),
    leave: new Set<() => void>(),
    move: new Set<(event: MouseEvent) => void>(),
    scroll: new Set<() => void>(),
  };
  const listen =
    <T>(set: Set<T>) =>
    (listener: T) => {
      set.add(listener);
      return { dispose: () => set.delete(listener) };
    };
  // The overlay widgets as Monaco holds them, and how often each was laid out.
  const overlays = new Map<
    string,
    { getDomNode: () => Element; getPosition: () => { preference: unknown } | null }
  >();
  const overlayLayouts: string[] = [];
  const page = {
    hidden: false,
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener);
    },
    createElement: element,
    dispatch: () => {
      // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may remove itself while it runs
      for (const listener of [...listeners]) listener();
    },
    listeners,
  };
  const none = { dispose: () => undefined };
  const editorOptions: Record<string, unknown> = {
    codeLensFontFamily: '',
    codeLensFontSize: 0,
    fontInfo: { fontFeatureSettings: '"liga" off', spaceWidth: 7 },
    fontSize: 14,
    lineHeight: 21,
  };
  // Each row's anchor as Monaco tracks it: its line, and whether an edit collapsed it to nothing.
  const anchors: { line: number; empty?: boolean }[] = [];
  const topOf = (line: number): number =>
    (line - 1) * LINE_PX +
    [...zones.values()]
      .filter((zone) => zone.afterLineNumber < line)
      .reduce((sum, zone) => sum + (zone.heightInPx ?? 0), 0);
  // The model's lines; a test may change one, as an edit would.
  const text = [...TEXT];
  const model = {
    version: 1,
    getVersionId: () => model.version,
    // As Monaco's model does, a line past the end throws.
    getLineContent: (line: number) => {
      const content = text[line - 1];
      if (content === undefined) throw new Error(`Illegal value for lineNumber: ${line}`);
      return content;
    },
    getLineMaxColumn: (line: number) => (text[line - 1] ?? '').length + 1,
    getOptions: () => ({ tabSize: 4 }),
    onDidChangeContent: (listener: () => void) => {
      contentListeners.add(listener);
      return none;
    },
  };
  const ctx = {
    editor: {
      changeViewZones: (
        callback: (accessor: {
          addZone: (zone: Zone) => string;
          layoutZone: (id: string) => void;
          removeZone: (id: string) => void;
        }) => void
      ) => {
        log.changes++;
        if (options.failDraw?.on === true) throw new Error('zones broke');
        callback({
          addZone: (zone) => {
            const id = String(nextZone++);
            zones.set(id, zone);
            return id;
          },
          layoutZone: (id) => {
            log.laidOut.push(id);
          },
          removeZone: (id) => {
            zones.delete(id);
          },
        });
      },
      getContentHeight: () => topOf(TEXT.length + 1),
      getScrollTop: () => view.scrollTop,
      getTopForLineNumber: (line: number) => topOf(line),
      getVisibleRanges: () => [{ startLineNumber: view.firstLine }],
      hasPendingScrollAnimation: () => false,
      setScrollTop: (top: number) => {
        view.scrollTop = top;
        view.scrolledTo.push(top);
      },
      createDecorationsCollection: () => ({
        clear: () => {
          anchors.length = 0;
        },
        getRange: (index: number) => {
          const anchor = anchors[index];
          return anchor === undefined
            ? null
            : { isEmpty: () => anchor.empty === true, startLineNumber: anchor.line };
        },
        set: (decorations: { range: { startLineNumber: number } }[]) => {
          anchors.length = 0;
          for (const decoration of decorations) {
            anchors.push({ line: decoration.range.startLineNumber });
          }
        },
      }),
      getOption: (option: string) => editorOptions[option],
      onDidChangeConfiguration: (
        listener: (event: { hasChanged: (option: string) => boolean }) => void
      ) => {
        configListeners.add(listener);
        return none;
      },
      onDidFocusEditorWidget: (listener: () => void) => {
        focusListeners.add(listener);
        return none;
      },
      onMouseMove: listen(mouse.move),
      onMouseLeave: listen(mouse.leave),
      onMouseDown: listen(mouse.down),
      onDidScrollChange: listen(mouse.scroll),
      getDomNode: () => ({ getBoundingClientRect: () => EDITOR_BOX }),
      getLayoutInfo: () => EDITOR_SIZE,
      addOverlayWidget: (widget: {
        getId: () => string;
        getDomNode: () => Element;
        getPosition: () => { preference: unknown } | null;
      }) => {
        overlays.set(widget.getId(), widget);
      },
      layoutOverlayWidget: (widget: { getId: () => string }) => {
        overlayLayouts.push(widget.getId());
      },
      removeOverlayWidget: (widget: { getId: () => string }) => {
        overlays.delete(widget.getId());
      },
    },
    model,
    monaco: {
      editor: {
        EditorOption: {
          codeLensFontFamily: 'codeLensFontFamily',
          codeLensFontSize: 'codeLensFontSize',
          fontInfo: 'fontInfo',
          fontSize: 'fontSize',
          lineHeight: 'lineHeight',
        },
        MouseTargetType: { CONTENT_TEXT, CONTENT_VIEW_ZONE },
        TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges: 1 },
      },
      Range: function Range(this: { startLineNumber: number }, startLineNumber: number) {
        this.startLineNumber = startLineNumber;
      },
    },
  };
  const fixture: Fixture = {
    blame: (id = 'h:1', version = model.version) => ({
      authors,
      id,
      lines: [0, 0, 0, 1, 1, 0, 0],
      times: [1, 1, 1, 9, 9, 1, 1],
      version,
    }),
    edit() {
      model.version++;
      for (const listener of contentListeners) listener();
    },
    model,
  };
  const bridge = {
    gitBlame: async (previous: string | null) => {
      log.previous.push(previous);
      // Answered on a later turn, as over Orca.
      await Promise.resolve();
      const answer = await answers(log.calls++, fixture);
      if (answer instanceof Error) throw answer;
      // As the worker does: a token the frame already holds is answered alone.
      if (answer !== null && 'lines' in answer && answer.id === previous) return { id: previous };
      return answer;
    },
    askDetailed: async (
      method: string,
      _params: object,
      _signal?: AbortSignal,
      opts?: { kind?: string }
    ) => {
      log.asked.push({ kind: opts?.kind, method });
      const result = (options.outline ?? (() => OUTLINE))(fixture);
      return result === null ? null : { result, truncated: options.truncated ?? 0 };
    },
  };
  const installed = installAuthorLens(ctx as never, bridge, outlineCutNote(), page as never);
  if (options.start !== false) installed.setState({ mode: 'lines', on: true });
  return {
    ...fixture,
    anchors,
    configure(option: string, value: unknown) {
      editorOptions[option] = value;
      for (const listener of configListeners) listener({ hasChanged: (key) => key === option });
    },
    focus() {
      for (const listener of focusListeners) listener();
    },
    installed,
    labels: () => [...zones.values()].map((zone) => zone.domNode.text),
    /** Moves the pointer to a page point over the zone with `zoneId`, or over text when null. */
    hover(zoneId: string | null, clientX = 300, clientY = 120) {
      const target =
        zoneId === null
          ? { type: CONTENT_TEXT }
          : { detail: { viewZoneId: zoneId }, type: CONTENT_VIEW_ZONE };
      const event = { event: { browserEvent: { clientX, clientY } }, target };
      for (const listener of mouse.move) listener(event);
    },
    leave() {
      for (const listener of mouse.leave) listener();
    },
    scroll() {
      for (const listener of mouse.scroll) listener();
    },
    mouse,
    overlayLayouts,
    overlays,
    /** The drawn tooltip, null while it is hidden, undefined before Monaco holds it. */
    tip() {
      const widget = overlays.get('phpantom.authorLens.tip');
      if (widget === undefined) return undefined;
      const node = widget.getDomNode();
      const position = widget.getPosition();
      if (node.style.display === 'none' || position === null) return null;
      return { at: position.preference, className: node.className, text: node.text };
    },
    log,
    model,
    page,
    text,
    view,
    zones,
  };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
async function tick(ms = AUTHOR_REFRESH_MS): Promise<void> {
  mock.timers.tick(ms);
  await settle();
}

afterEach(() => {
  mock.timers.reset();
});

const enable = (): void => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
};

test('rows are drawn above the lens row', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const zones = [...current.zones.values()];
  assert.ok(AUTHOR_ZONE_ORDINAL < LENS_ZONE_AFTER_COLUMN);
  assert.deepEqual(
    zones.map((zone) => [zone.afterLineNumber, zone.ordinal, zone.suppressMouseDown]),
    [
      [1, AUTHOR_ZONE_ORDINAL, true],
      [3, AUTHOR_ZONE_ORDINAL, true],
    ]
  );
  // Monaco's lens row: font 90% of 14 rounded down, height that times max(1.3, 21 / 14).
  assert.deepEqual(
    zones.map((zone) => zone.heightInPx),
    [18, 18]
  );
  const [classRow, methodRow] = zones.map((zone) => zone.domNode);
  assert.equal(classRow?.className, 'phpantom-author-lens');
  assert.equal(classRow?.style.fontSize, '12px');
  assert.equal(classRow?.style.lineHeight, '18px');
  // The method's row starts under its first non-blank column: four spaces of 7px.
  assert.equal(classRow?.style.paddingLeft, '0px');
  assert.equal(methodRow?.style.paddingLeft, '28px');
  const [icon] = classRow?.children ?? [];
  assert.equal(typeof icon === 'string' ? icon : icon?.className, 'codicon codicon-organization');
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  assert.deepEqual(current.log.asked, [
    { kind: 'background', method: 'textDocument/documentSymbol' },
  ]);
  current.installed.dispose();
  assert.equal(current.zones.size, 0);
});

test('an answer for an older version keeps the rows', async () => {
  enable();
  const current = lens((call, it) => {
    if (call === 0) return it.blame();
    // The bridge answers -1 when the model moved while Git ran; an older version id is the same case.
    return call === 1 ? it.blame('h:2', STALE_VERSION) : it.blame('h:3', it.model.version - 1);
  });
  await settle();
  const { changes } = current.log;
  current.edit();
  await current.installed.refresh();
  current.edit();
  await current.installed.refresh();
  assert.equal(current.log.calls, 3);
  assert.equal(current.log.changes, changes);
  assert.equal(current.log.asked.length, 1);
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  current.installed.dispose();
});

test('an outline for a version that moved keeps the rows', async () => {
  enable();
  let edits = 0;
  const current = lens((call, it) => it.blame(`h:${call}`), {
    outline: (it) => {
      // The person types while the outline is asked for, from the second refresh on.
      if (edits++ > 0) it.edit();
      return OUTLINE;
    },
  });
  await settle();
  const { changes } = current.log;
  await current.installed.refresh();
  assert.equal(current.log.changes, changes);
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  // Nothing was drawn from that answer, so its token is not kept.
  await current.installed.refresh();
  assert.deepEqual(current.log.previous, [null, 'h:0', 'h:0']);
  current.installed.dispose();
});

test('detached and refused answers keep the rows', async () => {
  enable();
  let outline: unknown = OUTLINE;
  const current = lens(
    (call, it) => {
      if (call === 1) return { detached: true };
      if (call === 2) return new BlameRefusedError('rate-limited');
      return it.blame(`h:${call}`);
    },
    { outline: () => outline }
  );
  await settle();
  const { changes } = current.log;
  await current.installed.refresh();
  await current.installed.refresh();
  // A null outline (aborted, held back or failed) keeps them too.
  outline = null;
  await current.installed.refresh();
  assert.equal(current.log.calls, 4);
  assert.equal(current.log.changes, changes);
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  current.installed.dispose();
});

test('a detached answer drops the change token', async () => {
  enable();
  const current = lens((call, it) => (call === 1 ? { detached: true } : it.blame()));
  await settle();
  await current.installed.refresh();
  await current.installed.refresh();
  assert.deepEqual(current.log.previous, [null, 'h:1', null]);
  current.installed.dispose();
});

test('a refresh after ready drops the change token, even with a blame in flight', async () => {
  enable();
  let release!: () => void;
  const current = lens((call, it) => {
    if (call === 1) {
      return new Promise<void>((resolve) => {
        release = resolve;
      }).then(() => it.blame('h:old'));
    }
    return it.blame();
  });
  await settle();
  void current.installed.refresh();
  await settle();
  // Ready arrives while the blame from the old session is out.
  const ready = current.installed.refresh({ full: true });
  release();
  await ready;
  await settle();
  assert.deepEqual(current.log.previous, [null, 'h:1', null]);
  await current.installed.refresh();
  assert.deepEqual(current.log.previous, [null, 'h:1', null, 'h:1']);
  current.installed.dispose();
});

test('null clears the rows', async () => {
  enable();
  const current = lens((call, it) => (call === 0 ? it.blame() : null));
  await settle();
  assert.equal(current.zones.size, 2);
  await current.installed.refresh();
  assert.equal(current.zones.size, 0);
  // And the next ask is for a full answer.
  await current.installed.refresh();
  assert.deepEqual(current.log.previous, [null, 'h:1', null]);
  current.installed.dispose();
});

test('an unchanged id asks nothing more', async () => {
  enable();
  const current = lens((call, it) => (call === 0 ? it.blame() : { id: 'h:1' }));
  await settle();
  const { changes } = current.log;
  await current.installed.refresh();
  assert.deepEqual(current.log.previous, [null, 'h:1']);
  assert.equal(current.log.asked.length, 1);
  assert.equal(current.log.changes, changes);
  current.installed.dispose();
});

test('hidden pages and recent edits skip the poll', async () => {
  enable();
  const current = lens(() => ({ id: 'h:1' }));
  await settle();
  assert.equal(current.log.calls, 1);
  current.page.hidden = true;
  await tick();
  assert.equal(current.log.calls, 1);
  current.page.hidden = false;
  current.page.dispatch();
  await settle();
  assert.equal(current.log.calls, 2);
  // An edit just before the tick: the poll waits for a quiet moment.
  await tick(AUTHOR_REFRESH_MS - AUTHOR_QUIET_MS / 2);
  current.edit();
  await tick(AUTHOR_QUIET_MS / 2);
  assert.equal(current.log.calls, 2);
  // A focus refresh is not the poll: it asks at once.
  current.focus();
  await settle();
  assert.equal(current.log.calls, 3);
  await tick();
  assert.equal(current.log.calls, 4);
  current.installed.dispose();
});

test('turning the setting off clears the rows and stops asking', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  assert.equal(current.zones.size, 2);
  current.installed.setState({ mode: 'lines', on: false });
  assert.equal(current.zones.size, 0);
  await tick(3 * AUTHOR_REFRESH_MS);
  current.focus();
  await current.installed.refresh();
  assert.equal(current.log.calls, 1);
  // On again: a full answer, since the rows it would leave unchanged are gone.
  current.installed.setState({ mode: 'lines', on: true });
  await settle();
  assert.deepEqual(current.log.previous, [null, null]);
  assert.equal(current.zones.size, 2);
  current.installed.dispose();
});

test('turned off and on again while a blame is out, it asks again', async () => {
  enable();
  let release!: () => void;
  const current = lens((call, it) => {
    if (call === 0) {
      return new Promise<void>((resolve) => {
        release = resolve;
      }).then(() => it.blame('h:off'));
    }
    return it.blame();
  });
  await settle();
  current.installed.setState({ mode: 'lines', on: false });
  current.installed.setState({ mode: 'lines', on: true });
  release();
  await settle();
  // The first answer was asked before the switch and is dropped; the second draws.
  assert.deepEqual(current.log.previous, [null, null]);
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  current.installed.dispose();
});

test('the lens asks nothing until it is turned on', async () => {
  enable();
  const current = lens(() => null, { start: false });
  await settle();
  await tick();
  assert.equal(current.log.calls, 0);
  current.installed.dispose();
});

test('a mode change redraws without asking Git', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  current.installed.setState({ mode: 'recent', on: true });
  assert.deepEqual(current.labels(), ['Bob +1', 'Bob +1']);
  assert.equal(current.log.calls, 1);
  assert.equal(current.log.asked.length, 1);
  current.installed.dispose();
});

test('a mode change after an edit asks again rather than draw on moved lines', async () => {
  enable();
  const current = lens((_call, it) => it.blame(`h:${it.model.version}`));
  await settle();
  current.edit();
  current.installed.setState({ mode: 'recent', on: true });
  await settle();
  assert.deepEqual(current.log.previous, [null, 'h:1']);
  assert.deepEqual(current.labels(), ['Bob +1', 'Bob +1']);
  current.installed.dispose();
});

test('names are set as text', async () => {
  enable();
  const current = lens((_call, it) => it.blame(), { authors: ['<b>&"Ada"</b>', 'Bob'] });
  await settle();
  assert.deepEqual(current.labels(), ['<b>&"Ada"</b> +1', 'Bob +1']);
  current.hover('0');
  await tick(TIP_DELAY_MS);
  assert.equal(current.tip()?.text, '<b>&"Ada"</b>: 4 lines\nBob: 2 lines');
  current.installed.dispose();
});

test('a font change redraws the rows at the new height', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  current.configure('codeLensFontSize', 20);
  // 20 times max(1.3, 21 / 14).
  assert.deepEqual(
    [...current.zones.values()].map((zone) => zone.heightInPx),
    [30, 30]
  );
  current.installed.dispose();
});

test('rows follow their lines when the model changes', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const ids = [...current.zones.keys()];
  // An edit that moves no row lays out nothing.
  current.edit();
  assert.deepEqual(current.log.laidOut, []);
  // Enter at the end of the line above the method: its anchor moves down a line, and only its zone is laid out again.
  const method = current.anchors[1];
  if (method !== undefined) method.line += 1;
  current.edit();
  assert.deepEqual(
    [...current.zones.values()].map((zone) => zone.afterLineNumber),
    [1, 4]
  );
  assert.deepEqual(current.log.laidOut, [ids[1]]);
  // Two lines typed above the class move both.
  for (const anchor of current.anchors) anchor.line += 2;
  current.edit();
  assert.deepEqual(
    [...current.zones.values()].map((zone) => zone.afterLineNumber),
    [3, 6]
  );
  assert.deepEqual(current.log.laidOut, [ids[1], ids[0], ids[1]]);
  current.installed.dispose();
});

test('a malformed symbol in the outline is left out and the other rows are drawn', async () => {
  enable();
  const current = lens((_call, it) => it.blame(), {
    outline: () => [null, { name: 'broken', kind: 5 }, ...OUTLINE],
  });
  await settle();
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  current.installed.dispose();
});

test('an outline the worker cut says so in a note, and its rows are still drawn', async () => {
  enable();
  let current: ReturnType<typeof lens> | undefined;
  const notes = await withNotes(async () => {
    current = lens((_call, it) => it.blame(), { truncated: 7 });
    await settle();
  });
  assert.deepEqual(notes, [
    'The outline was too large to send whole: its last 7 symbols, and their author rows, are left out.',
  ]);
  assert.deepEqual(current?.labels(), ['Ada +1', 'Bob +1']);
  current?.installed.dispose();
});

test('an empty outline keeps the token, and the next poll asks PHPantom alone', async () => {
  enable();
  let outline: unknown[] = [];
  const current = lens((_call, it) => it.blame(), { outline: () => outline });
  await settle();
  assert.equal(current.zones.size, 0);
  // PHPantom has indexed by the next tick: the blame is unchanged, so only the outline is asked again.
  outline = OUTLINE;
  await tick();
  assert.deepEqual(current.log.previous, [null, 'h:1']);
  assert.equal(current.log.asked.length, 2);
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  // With rows drawn, an unchanged blame asks nothing more.
  await tick();
  assert.equal(current.log.asked.length, 2);
  current.installed.dispose();
});

test('an empty outline after an edit clears the rows', async () => {
  enable();
  let outline: unknown[] = OUTLINE;
  const current = lens((call, it) => it.blame(`h:${call}`), { outline: () => outline });
  await settle();
  assert.equal(current.zones.size, 2);
  outline = [];
  current.edit();
  await tick();
  assert.equal(current.zones.size, 0);
  assert.deepEqual(current.log.previous, [null, 'h:0']);
  current.installed.dispose();
});

test('a file that keeps having no blame is polled once every few ticks, until an edit or focus', async () => {
  enable();
  const current = lens(() => null);
  await settle();
  for (let miss = 1; miss < MISSES_BEFORE_BACKOFF; miss++) await tick();
  assert.equal(current.log.calls, MISSES_BEFORE_BACKOFF);
  for (let idle = 1; idle < BACKOFF_TICKS; idle++) await tick();
  assert.equal(current.log.calls, MISSES_BEFORE_BACKOFF);
  await tick();
  assert.equal(current.log.calls, MISSES_BEFORE_BACKOFF + 1);
  // An edit puts the poll back at its full rate.
  current.edit();
  await tick();
  assert.equal(current.log.calls, MISSES_BEFORE_BACKOFF + 2);
  // So does focus, which also asks at once.
  for (let tickCount = 0; tickCount < MISSES_BEFORE_BACKOFF; tickCount++) await tick();
  const before = current.log.calls;
  await tick();
  assert.equal(current.log.calls, before);
  current.focus();
  await settle();
  await tick();
  assert.equal(current.log.calls, before + 2);
  current.installed.dispose();
});

test('adding or removing rows above the view keeps the first visible line in place', async () => {
  enable();
  const current = lens((call, it) => (call === 0 ? it.blame() : null));
  // Scrolled so line 5 is the first visible line, 3px of it hidden above the view.
  current.view.firstLine = 5;
  current.view.scrollTop = 4 * LINE_PX + 3;
  await settle();
  // Two 18px rows went in above line 5: the view scrolls down by 36px with them.
  assert.deepEqual(current.view.scrolledTo, [4 * LINE_PX + 36 + 3]);
  await current.installed.refresh();
  assert.equal(current.zones.size, 0);
  assert.deepEqual(current.view.scrolledTo, [4 * LINE_PX + 36 + 3, 4 * LINE_PX + 3]);
  current.installed.dispose();
});

test('at the top of the file the rows do not scroll the view', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  assert.equal(current.zones.size, 2);
  current.installed.setState({ mode: 'lines', on: false });
  assert.deepEqual(current.view.scrolledTo, []);
  current.installed.dispose();
});

test('a failure to draw is logged, and the lens keeps asking', async () => {
  enable();
  const errors: unknown[][] = [];
  const logged = mock.method(console, 'error', (...args: unknown[]) => {
    errors.push(args);
  });
  try {
    const failDraw = { on: true };
    const current = lens((_call, it) => it.blame(), { failDraw });
    await settle();
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.[0], 'PHPantom author lens failed to draw');
    await current.installed.refresh();
    assert.equal(current.log.calls, 2);
    assert.equal(errors.length, 2);
    // The token of an answer that failed to draw was not kept: once drawing works, the same answer is asked for in full.
    failDraw.on = false;
    await current.installed.refresh();
    assert.deepEqual(current.log.previous, [null, null, null]);
    assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
    current.installed.dispose();
    // A request that fails is not a drawing failure: nothing more is logged.
    const quiet = lens(() => new Error('Git blame unavailable'));
    await settle();
    assert.equal(quiet.log.calls, 1);
    assert.equal(errors.length, 2);
    quiet.installed.dispose();
  } finally {
    logged.mock.restore();
  }
});

test('a blame that fails keeps the rows, and the poll waits until something changes', async () => {
  enable();
  const current = lens((call, it) => (call === 0 ? it.blame() : new Error('Git was killed')));
  await settle();
  const { changes } = current.log;
  await current.installed.refresh();
  assert.equal(current.log.changes, changes);
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  // A timeout would come again on every tick: the poll stays quiet while the text is the same.
  await tick();
  await tick();
  assert.equal(current.log.calls, 2);
  // An edit lets the poll ask, once the text is quiet.
  current.edit();
  await tick();
  assert.equal(current.log.calls, 3);
  await tick();
  assert.equal(current.log.calls, 3);
  // Focus asks at once; it failed again, so the poll stays quiet after it too.
  current.focus();
  await settle();
  assert.equal(current.log.calls, 4);
  await tick();
  assert.equal(current.log.calls, 4);
  current.installed.dispose();
});

test('a blame the bridge refuses is asked again on the next tick', async () => {
  enable();
  const current = lens((call, it) => {
    if (call === 1) return new BlameRefusedError('rate-limited');
    return it.blame(`h:${call}`);
  });
  await settle();
  current.edit();
  await tick();
  assert.equal(current.log.calls, 2);
  await tick();
  assert.equal(current.log.calls, 3);
  assert.deepEqual(current.log.previous, [null, 'h:0', 'h:0']);
  current.installed.dispose();
});

test('a blame that fails after an edit holds back the poll only for the text it asked about', async () => {
  enable();
  const current = lens((call, it) => {
    if (call !== 1) return it.blame(`h:${call}`);
    // Typed while Git ran, then Git was killed.
    it.edit();
    return new Error('Git was killed');
  });
  await settle();
  await current.installed.refresh();
  assert.equal(current.log.calls, 2);
  await tick();
  assert.equal(current.log.calls, 3);
  current.installed.dispose();
});

test('deleting a method removes its row and leaves no two rows on one line', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const [classId, methodId] = [...current.zones.keys()];
  // Scrolled down, so a row that goes is felt in the view.
  current.view.firstLine = 6;
  current.view.scrollTop = 5 * LINE_PX + 36 + 2;
  // The method's lines are deleted: Monaco collapses its anchor to an empty range at the deletion start.
  const [classAnchor, methodAnchor] = current.anchors;
  if (methodAnchor !== undefined) {
    methodAnchor.empty = true;
    methodAnchor.line = 4;
  }
  current.edit();
  assert.deepEqual([...current.zones.keys()], [classId]);
  assert.equal(current.zones.has(methodId ?? ''), false);
  assert.deepEqual(
    current.anchors.map((anchor) => anchor.line),
    [classAnchor?.line]
  );
  // One 18px row went above line 6: the view moves up with it.
  assert.deepEqual(current.view.scrolledTo, [5 * LINE_PX + 18 + 2]);
  current.installed.dispose();
});

test('two rows that land on one line keep only the first', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const [classId] = [...current.zones.keys()];
  const [classAnchor, methodAnchor] = current.anchors;
  if (classAnchor !== undefined && methodAnchor !== undefined) methodAnchor.line = classAnchor.line;
  current.edit();
  assert.deepEqual([...current.zones.keys()], [classId]);
  assert.equal(current.anchors.length, 1);
  current.installed.dispose();
});

test('dispose removes the rows, stops the poll and the listeners', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  assert.equal(current.page.listeners.size, 1);
  assert.equal(current.overlays.size, 1);
  current.installed.dispose();
  assert.equal(current.zones.size, 0);
  assert.equal(current.page.listeners.size, 0);
  assert.equal(current.overlays.size, 0);
  for (const listeners of Object.values(current.mouse)) assert.equal(listeners.size, 0);
  await tick(3 * AUTHOR_REFRESH_MS);
  assert.equal(current.log.calls, 1);
});

test('resting the pointer on a row shows its authors below the pointer', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  assert.equal(current.tip(), null);
  current.hover('0', 300, 120);
  await tick(TIP_DELAY_MS - 1);
  assert.equal(current.tip(), null);
  // Moving within the row while waiting moves where the tooltip will show, without starting over.
  current.hover('0', 310, 122);
  await tick(1);
  assert.deepEqual(current.tip(), {
    at: { left: 310 - EDITOR_BOX.left, top: 122 - EDITOR_BOX.top + 16 },
    className: 'phpantom-author-tip',
    text: 'Ada: 4 lines\nBob: 2 lines',
  });
  assert.ok(current.overlayLayouts.length > 0);
  current.installed.dispose();
});

test('the pointer leaving a row before the delay shows nothing', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  current.hover('0');
  current.hover(null);
  await tick(TIP_DELAY_MS);
  assert.equal(current.tip(), null);
  current.installed.dispose();
});

test('the tooltip goes when the pointer moves onto text, leaves the editor, or the view scrolls', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  for (const away of [() => current.hover(null), () => current.leave(), () => current.scroll()]) {
    current.hover('0');
    await tick(TIP_DELAY_MS);
    assert.notEqual(current.tip(), null);
    away();
    assert.equal(current.tip(), null);
  }
  current.installed.dispose();
});

test('the tooltip goes when the text changes or the rows are drawn again', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  current.hover('0');
  await tick(TIP_DELAY_MS);
  // A mode change over the same text draws the rows again at once.
  current.installed.setState({ mode: 'recent', on: true });
  assert.equal(current.tip(), null);
  const [, method] = current.zones.keys();
  current.hover(method ?? '');
  await tick(TIP_DELAY_MS);
  assert.notEqual(current.tip(), null);
  current.edit();
  assert.equal(current.tip(), null);
  current.installed.dispose();
});

test('from the tooltip of one row, another row shows its own at once', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  current.hover('0');
  await tick(TIP_DELAY_MS);
  current.hover('1');
  assert.equal(current.tip()?.text, 'Bob: 2 lines\nAda: 1 line');
  current.installed.dispose();
});

test('a row near the bottom or right edge keeps its tooltip inside the editor', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const bottom = EDITOR_BOX.top + EDITOR_SIZE.height - 10;
  const right = EDITOR_BOX.left + EDITOR_SIZE.width - 5;
  current.hover('0', right, bottom);
  await tick(TIP_DELAY_MS);
  assert.deepEqual(current.tip()?.at, {
    left: EDITOR_SIZE.width - TIP_SIZE.width,
    top: EDITOR_SIZE.height - 10 - 16 - TIP_SIZE.height,
  });
  current.installed.dispose();
});

test('a zone that is not a row shows no tooltip', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  current.hover('lens-zone');
  await tick(TIP_DELAY_MS);
  assert.equal(current.tip(), null);
  current.installed.dispose();
});

test('an outline that stays empty is asked for less often, until it has symbols or the text changes', async () => {
  enable();
  let outline: unknown[] = [];
  // One token per text, so an unchanged blame is answered with the token alone.
  const current = lens((_call, it) => it.blame(`h:${it.model.version}`), {
    outline: () => outline,
  });
  await settle();
  for (let miss = 1; miss < MISSES_BEFORE_BACKOFF; miss++) await tick();
  assert.equal(current.log.asked.length, MISSES_BEFORE_BACKOFF);
  for (let idle = 1; idle < BACKOFF_TICKS; idle++) await tick();
  assert.equal(current.log.calls, MISSES_BEFORE_BACKOFF);
  assert.equal(current.log.asked.length, MISSES_BEFORE_BACKOFF);
  await tick();
  assert.equal(current.log.asked.length, MISSES_BEFORE_BACKOFF + 1);
  // An outline with symbols puts the poll back at its full rate.
  outline = OUTLINE;
  for (let idle = 0; idle < BACKOFF_TICKS; idle++) await tick();
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  const { calls } = current.log;
  await tick();
  assert.equal(current.log.calls, calls + 1);
  // So does an edit, once empty outlines have backed the poll off again.
  outline = [];
  current.edit();
  await tick();
  for (let miss = 1; miss < MISSES_BEFORE_BACKOFF; miss++) await tick();
  const before = current.log.calls;
  await tick();
  assert.equal(current.log.calls, before);
  current.edit();
  await tick();
  assert.equal(current.log.calls, before + 1);
  current.installed.dispose();
});

test('after an outline that failed, the next tick asks about the same blame and for the outline alone', async () => {
  enable();
  let outline: unknown = null;
  const current = lens((_call, it) => it.blame(), { outline: () => outline });
  await settle();
  assert.equal(current.zones.size, 0);
  outline = OUTLINE;
  await tick();
  assert.deepEqual(current.log.previous, [null, 'h:1']);
  assert.equal(current.log.asked.length, 2);
  assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
  current.installed.dispose();
});

test('re-indenting a declaration line moves its row with it', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const method = (): string | undefined =>
    [...current.zones.values()][1]?.domNode.style.paddingLeft;
  assert.equal(method(), '28px');
  current.text[3] = '        function f()';
  current.edit();
  assert.equal(method(), '56px');
  current.text[3] = 'function f()';
  current.edit();
  assert.equal(method(), '0px');
  assert.deepEqual(current.log.laidOut, []);
  current.installed.dispose();
});

test('a font change after an edit lays the rows out again without a new blame', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const ids = [...current.zones.keys()];
  current.edit();
  const asked = current.log.previous.length;
  current.configure('codeLensFontSize', 20);
  const zones = [...current.zones.values()];
  assert.deepEqual(
    zones.map((zone) => [
      zone.heightInPx,
      zone.domNode.style.fontSize,
      zone.domNode.style.lineHeight,
    ]),
    [
      [30, '20px', '30px'],
      [30, '20px', '30px'],
    ]
  );
  assert.deepEqual(current.log.laidOut, ids);
  assert.equal(current.log.previous.length, asked);
  current.installed.dispose();
});

test('the tooltip is no taller than the editor', async () => {
  enable();
  const current = lens((_call, it) => it.blame());
  await settle();
  const [first] = current.zones.keys();
  current.hover(first ?? null);
  await tick(TIP_DELAY_MS);
  const tip = current.overlays.get('phpantom.authorLens.tip')?.getDomNode();
  assert.equal(tip?.style.maxHeight, `${EDITOR_SIZE.height}px`);
  current.installed.dispose();
});

test('a row that cannot be built leaves the rows drawn before, and no zone behind', async () => {
  enable();
  const logged = mock.method(console, 'error', () => undefined);
  let outlines = 0;
  try {
    const current = lens(
      (call, it) => {
        if (call === 0) return it.blame();
        // A blame of more lines than the model has, with an outline that reaches past its end.
        const longer = it.blame('h:2');
        return { ...longer, lines: [...longer.lines, 0, 0, 0], times: [...longer.times, 1, 1, 1] };
      },
      {
        outline: () =>
          outlines++ === 0
            ? OUTLINE
            : [
                ...OUTLINE,
                { kind: 12, name: 'g', range: range(7, 9), selectionRange: range(8, 8) },
              ],
      }
    );
    await settle();
    const before = [...current.zones.keys()];
    assert.equal(before.length, 2);
    await current.installed.refresh();
    assert.equal(logged.mock.callCount(), 1);
    assert.deepEqual([...current.zones.keys()], before);
    assert.deepEqual(current.labels(), ['Ada +1', 'Bob +1']);
    current.installed.dispose();
  } finally {
    logged.mock.restore();
  }
});
