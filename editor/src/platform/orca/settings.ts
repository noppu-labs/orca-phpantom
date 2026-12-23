/** What a watch needs of Orca's settings; tests pass their own. */
interface Settings {
  get: (key: string) => Promise<unknown>;
  onDidChange: (listener: () => void) => { dispose: () => void };
}

/** Tells `apply` what `read` makes of the settings, now and after each change; `fallback` when a read fails. */
function watchSettings<Value>(
  read: (settings: Settings) => Promise<Value>,
  fallback: Value,
  apply: (value: Value) => void,
  settings: Settings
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

export { watchSettings };
export type { Settings };
