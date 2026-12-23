// Adapted from actus7/orca-autocomplete editor/src/lsp.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// What the language feature providers share: their types, the server name they show, and the cancellation and disposal helpers.

import type { Disposable } from 'orca';

import { isRecord } from '../../../../../src/utils/json.ts';
import type { monaco } from '../../../platform/monaco/monaco.ts';
import { isListOf, isString } from './checks.ts';

type Model = monaco.editor.ITextModel;

const SERVER_NAME = 'PHPantom';

/** Monaco's cancellation token as an AbortSignal for one request. */
async function withSignal<Result>(
  token: monaco.CancellationToken,
  run: (signal: AbortSignal) => Promise<Result>
): Promise<Result> {
  const controller = new AbortController();
  if (token.isCancellationRequested) controller.abort();
  const listener = token.onCancellationRequested(() => {
    controller.abort();
  });
  try {
    return await run(controller.signal);
  } finally {
    listener.dispose();
  }
}

/** The error Monaco takes as a cancellation: a resolve that ends this way is asked again later. */
function canceled(): Error {
  const error = new Error('Canceled');
  error.name = 'Canceled';
  return error;
}

/** The server's capability at `path`, or undefined where the path leaves its objects. */
function capability(capabilities: Record<string, unknown>, ...path: string[]): unknown {
  let value: unknown = capabilities;
  for (const key of path) {
    if (!isRecord(value)) return undefined;
    value = value[key];
  }
  return value;
}

const isStringList = (value: unknown): value is string[] => isListOf(value, isString);

/** `value` when it is a list of texts (trigger characters, code action kinds), else undefined. */
const listOrUndefined = (value: unknown): string[] | undefined =>
  isStringList(value) ? value : undefined;

/** The dispose of a result that holds nothing, and the release of semantic tokens nothing keeps. */
function noop(): void {
  // Nothing to release.
}

function disposeAll(list: Disposable[]): Disposable {
  return {
    dispose() {
      for (const item of list.splice(0)) item.dispose();
    },
  };
}

export { SERVER_NAME, canceled, capability, disposeAll, listOrUndefined, noop, withSignal };
export type { Model };
