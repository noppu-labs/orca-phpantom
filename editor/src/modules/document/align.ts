// Which line of a base text each line of an edited copy comes from.

/** The place in the copy of a line the base does not have. */
const NEW_LINE = -1;

/**
 * For each line of `side`, the index of the line of `base` it is, or `NEW_LINE`. It takes the fewest
 * added, removed and replaced lines, and among those keeps the most lines. A replaced line counts
 * once. A longest common subsequence sees an addition and a removal instead, and among equal lines
 * it can put the two far apart. Time and memory grow with the product of the two lengths.
 */
function alignToBase(base: readonly string[], side: readonly string[]): number[] {
  // An edit outweighs every line that could be kept, so kept lines only settle ties.
  const edit = Math.min(base.length, side.length) + 1;
  const width = side.length + 1;
  // Holds, at b * width + s, the cost of turning the first b lines of base into the first s of side.
  const costs = new Int32Array((base.length + 1) * width);
  const step = (fromBase: number, fromSide: number): number =>
    costs[(fromBase - 1) * width + fromSide - 1] +
    (base[fromBase - 1] === side[fromSide - 1] ? -1 : edit);
  for (let fromSide = 1; fromSide < width; fromSide += 1) {
    costs[fromSide] = fromSide * edit;
  }
  for (let fromBase = 1; fromBase <= base.length; fromBase += 1) {
    costs[fromBase * width] = fromBase * edit;
    for (let fromSide = 1; fromSide < width; fromSide += 1) {
      const at = fromBase * width + fromSide;
      costs[at] = Math.min(
        step(fromBase, fromSide),
        costs[at - width] + edit,
        costs[at - 1] + edit
      );
    }
  }
  const origins = side.map(() => NEW_LINE);
  let [fromBase, fromSide] = [base.length, side.length];
  while (fromBase > 0 && fromSide > 0) {
    const at = fromBase * width + fromSide;
    if (costs[at] === step(fromBase, fromSide)) {
      fromBase -= 1;
      fromSide -= 1;
      if (base[fromBase] === side[fromSide]) origins[fromSide] = fromBase;
    } else if (costs[at] === costs[at - width] + edit) {
      fromBase -= 1;
    } else {
      fromSide -= 1;
    }
  }
  return origins;
}

export { alignToBase, NEW_LINE };
