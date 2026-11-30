// Orca's frame API as a BridgeHost, and the code lens setting as the frame follows it. No Monaco here, so its save hook can be tested against Orca's mock host.
import type { PluginRequestArgs } from 'orca';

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

/** What `watchCodeLenses` needs of Orca's settings; tests pass their own. */
interface LensSettings {
  get: (key: string) => Promise<unknown>;
  onDidChange: (listener: () => void) => { dispose: () => void };
}

/**
 * Tells `apply` whether code lenses are wanted, now and after each settings change. They are on
 * unless the `codeLenses` setting is false, and on when the setting cannot be read.
 */
function watchCodeLenses(
  apply: (wanted: boolean) => void,
  settings: LensSettings = orca.settings
): { dispose: () => void } {
  // Counts the reads, so an answer that arrives after a later read's, or after dispose, is dropped.
  let latest = 0;
  const read = (): void => {
    latest += 1;
    const mine = latest;
    const tell = (wanted: boolean): void => {
      if (mine === latest) apply(wanted);
    };
    settings.get(CODE_LENSES_SETTING).then(
      (value) => {
        tell(value !== false);
      },
      () => {
        tell(true);
      }
    );
  };
  read();
  const listening = settings.onDidChange(read);
  return {
    dispose() {
      latest += 1;
      listening.dispose();
    },
  };
}

export { frameHost, watchCodeLenses };
