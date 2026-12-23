// Adapted from actus7/orca-autocomplete editor/src/lsp-convert.ts @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Where a prepareRename answer puts the name, and why a rename that reaches other files is refused.

import type { LspRange } from '../../../../../src/protocol.ts';
import { isRecord } from '../../../../../src/utils/json.ts';

/** Whether `value` can be read as a range: an object whose `start` and `end` are there. */
const isLspRange = (value: unknown): value is LspRange =>
  isRecord(value) &&
  value.start !== undefined &&
  value.start !== null &&
  value.end !== undefined &&
  value.end !== null;

/**
 * Where a prepareRename answer puts the name: its `range`, or the answer itself when it is a bare range.
 * Throws when it has neither: there is no range to read.
 */
function renameRange(answer: unknown): LspRange {
  const target = isRecord(answer) ? (answer.range ?? answer) : answer;
  if (!isLspRange(target)) throw new TypeError('the prepareRename answer has no range');
  return target;
}

const renameReachesOtherFiles = (count: number): string =>
  `Renaming here would also change ${count} other ${count === 1 ? 'file' : 'files'}. Cross-file rename isn't supported yet.`;

export { renameRange, renameReachesOtherFiles };
