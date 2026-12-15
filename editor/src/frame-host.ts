// Orca's frame API as a BridgeHost, and the code lens and author lens settings as the frame follows them. No Monaco here, so its save hook can be tested against Orca's mock host.
import type { PluginRequestArgs } from 'orca';

import type { AuthorMode } from './author-rows.ts';
import type { BridgeHost, WorkspaceContext } from './bridge.ts';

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
 * change. It is on unless `authorLens` is false, shows the newest author only when `authorLensMode`
 * is `recent`, and is on with `lines` when the settings cannot be read.
 */
function watchAuthorLens(
  apply: (state: { on: boolean; mode: AuthorMode }) => void,
  settings: LensSettings = orca.settings
): { dispose: () => void } {
  return watchSettings(
    async (from) => {
      const [on, mode] = await Promise.all([
        from.get(AUTHOR_LENS_SETTING),
        from.get(AUTHOR_LENS_MODE_SETTING),
      ]);
      return {
        mode: mode === 'recent' ? ('recent' as const) : ('lines' as const),
        on: on !== false,
      };
    },
    { mode: 'lines', on: true },
    apply,
    settings
  );
}

export { frameHost, watchAuthorLens, watchCodeLenses };
