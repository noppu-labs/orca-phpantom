import { watchSettings, type Settings } from '../../../platform/orca/settings.ts';

const CODE_LENSES_SETTING = 'codeLenses';

/**
 * Tells `apply` whether code lenses are wanted, now and after each settings change. They are on
 * unless the `codeLenses` setting is false, and on when the setting cannot be read.
 */
function watchCodeLenses(
  apply: (wanted: boolean) => void,
  settings: Settings
): { dispose: () => void } {
  return watchSettings(
    async (from) => (await from.get(CODE_LENSES_SETTING)) !== false,
    true,
    apply,
    settings
  );
}

export { watchCodeLenses };
