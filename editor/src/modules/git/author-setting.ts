import type { Settings } from '../../platform/orca/settings.ts';
import type { AuthorMode, AuthorState } from './author-rows.ts';

const AUTHOR_LENS_SETTING = 'authorLens';
const AUTHOR_LENS_MODE_SETTING = 'authorLensMode';
/** How long the author lens waits to read `authorLens` again after a failed read: one poll. */
const SETTINGS_RETRY_MS = 10_000;

/**
 * Tells `apply` whether the author lens is wanted and what it shows, now and after each settings
 * change. It is on unless `authorLens` is false, and shows the newest author only when
 * `authorLensMode` is `recent`. Each setting is read on its own, and a failed read keeps the last
 * value read: off until `authorLens` has been read once. Each failed read of it is tried again
 * after `retryMs`.
 */
function watchAuthorLens(
  apply: (state: AuthorState) => void,
  settings: Settings,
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

export { watchAuthorLens };
