// Orca's frame API as a BridgeHost, and the code lens and author lens settings as the frame follows them. No Monaco here, so its save hook can be tested against Orca's mock host.

import type { PluginRequestArgs } from 'orca';

import type { AuthorMode, AuthorState } from '../../modules/git/author-rows.ts';
import type { BridgeHost, WorkspaceContext } from '../../modules/bridge/bridge.ts';

function context(
  value: { workspaceId?: string; branch: string; displayName: string } | null
): WorkspaceContext | null {
  return value
    ? {
        branch: value.branch,
        displayName: value.displayName,
        workspaceId: value.workspaceId ?? null,
      }
    : null;
}

function frameHost(): BridgeHost {
  return {
    on: (event, handler) => orca.plugin.on(event, handler),
    onFirstInput(listener) {
      // Capture on the window (globalThis in the frame): Monaco stops some events, and editor.focus() at start is not input.
      const handler = (): void => {
        listener();
      };
      globalThis.addEventListener('pointerdown', handler, true);
      globalThis.addEventListener('keydown', handler, true);
      return {
        dispose() {
          globalThis.removeEventListener('pointerdown', handler, true);
          globalThis.removeEventListener('keydown', handler, true);
        },
      };
    },
    onSaved(listener) {
      // Orca waits for a promise a handler returns before saving; this one returns nothing, so it never delays a save.
      return orca.on('editor.flush', () => {
        listener();
      });
    },
    onSettingsChanged: (listener) =>
      orca.settings.onDidChange(() => {
        listener();
      }),
    onVisible(listener) {
      const handler = (): void => {
        if (document.visibilityState === 'visible') listener();
      };
      document.addEventListener('visibilitychange', handler);
      return {
        dispose: () => {
          document.removeEventListener('visibilitychange', handler);
        },
      };
    },
    // `orca.on` subscribes through `events.subscribe` itself, and a new subscriber hears the current context first.
    onWorkspaceChanged: (listener) =>
      orca.on('workspace.changed', (payload) => {
        listener(context(payload.context));
      }),
    readContext: async () => context(await orca.host.call('workspace.readContext', {})),
    request: async (name, input, options) =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the declared overload takes its arguments as a tuple, which TypeScript cannot build for a generic name
      orca.plugin.request(name, ...([input, options] as unknown as PluginRequestArgs<typeof name>)),
  };
}

const CODE_LENSES_SETTING = 'codeLenses';
const AUTHOR_LENS_SETTING = 'authorLens';
const AUTHOR_LENS_MODE_SETTING = 'authorLensMode';
/** How long the author lens waits to read `authorLens` again after a failed read: one poll. */
const SETTINGS_RETRY_MS = 10_000;

/** What the watchers need of Orca's settings; tests pass their own. */
interface LensSettings {
  get: (key: string) => Promise<unknown>;
  onDidChange: (listener: () => void) => { dispose: () => void };
}

/** Tells `apply` what `read` makes of the settings, now and after each change; `fallback` when a read fails. */
function watchSettings<Value>(
  read: (settings: LensSettings) => Promise<Value>,
  fallback: Value,
  apply: (value: Value) => void,
  settings: LensSettings
): { dispose: () => void } {
  // Counts the reads, so an answer that arrives after a later read's, or after dispose, is dropped.
  let latest = 0;
  const reread = (): void => {
    latest += 1;
    const mine = latest;
    const tell = (value: Value): void => {
      if (mine === latest) apply(value);
    };
    read(settings).then(tell, () => {
      tell(fallback);
    });
  };
  reread();
  const listening = settings.onDidChange(reread);
  return {
    dispose() {
      latest += 1;
      listening.dispose();
    },
  };
}

/**
 * Tells `apply` whether code lenses are wanted, now and after each settings change. They are on
 * unless the `codeLenses` setting is false, and on when the setting cannot be read.
 */
function watchCodeLenses(
  apply: (wanted: boolean) => void,
  settings: LensSettings = orca.settings
): { dispose: () => void } {
  return watchSettings(
    async (from) => (await from.get(CODE_LENSES_SETTING)) !== false,
    true,
    apply,
    settings
  );
}

/**
 * Tells `apply` whether the author lens is wanted and what it shows, now and after each settings
 * change. It is on unless `authorLens` is false, and shows the newest author only when
 * `authorLensMode` is `recent`. Each setting is read on its own, and a failed read keeps the last
 * value read: off until `authorLens` has been read once, which is tried again after `retryMs`.
 */
function watchAuthorLens(
  apply: (state: AuthorState) => void,
  settings: LensSettings = orca.settings,
  retryMs = SETTINGS_RETRY_MS
): { dispose: () => void } {
  let state: AuthorState = { mode: 'lines', on: false };
  // Counts the reads, so an answer that arrives after a later read's, or after dispose, is dropped.
  let latest = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const read = async <Value>(
    key: string,
    parse: (value: unknown) => Value
  ): Promise<Value | null> => settings.get(key).then(parse, () => null);
  const reread = (): void => {
    latest += 1;
    const mine = latest;
    clearTimeout(retry);
    void Promise.all([
      read(AUTHOR_LENS_SETTING, (value) => value !== false),
      read(AUTHOR_LENS_MODE_SETTING, (value): AuthorMode =>
        value === 'recent' ? 'recent' : 'lines'
      ),
    ]).then(([on, mode]) => {
      if (mine !== latest) return;
      state = { mode: mode ?? state.mode, on: on ?? state.on };
      apply(state);
      if (on !== null) return;
      const timer = setTimeout(reread, retryMs);
      // Why: under Node (the tests) a watch never disposed must not keep the process alive; a browser timer is a number.
      if (typeof timer === 'object') timer.unref?.();
      retry = timer;
    });
  };
  reread();
  const listening = settings.onDidChange(reread);
  return {
    dispose() {
      latest += 1;
      clearTimeout(retry);
      listening.dispose();
    },
  };
}

export { frameHost, watchAuthorLens, watchCodeLenses };
