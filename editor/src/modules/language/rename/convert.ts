// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Where a prepareRename answer puts the name, and why a rename that reaches other files is refused.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord, isTruthy } from '../../../../../src/utils/json.ts';
import { isRange } from '../lsp/positions.ts';

/**
 * Where a prepareRename answer puts the name: its `range`, or the answer itself when it is a bare range.
 * `'default'` leaves the range to the editor. Null when it gives none: there is nothing to rename there.
 */
function parsePrepareRename(value: unknown): { range: LspRange } | 'default' | null {
  if (!isRecord(value)) return null;
  if (isTruthy(value.defaultBehavior)) return 'default';
  const range = value.range ?? value;
  return isRange(range) ? { range } : null;
}

const renameReachesOtherFiles = (count: number): string =>
  `Renaming here would also change ${count} other ${count === 1 ? 'file' : 'files'}. Cross-file rename isn't supported yet.`;

export { parsePrepareRename, renameReachesOtherFiles };
