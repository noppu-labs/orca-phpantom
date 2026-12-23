// Which line of a base text each line of an edited copy comes from.

/** Given instead of a base index to a line of the copy that the base does not have. */
const NEW_LINE = -1;

/**
 * For each line of `side`, the index of the line of `base` it is, or `NEW_LINE`. It takes the fewest
 * added, removed and replaced lines, and among those keeps the most lines. A replaced line counts
 * once. A longest common subsequence sees an addition and a removal instead, and among equal lines
 * it can put the two far apart. Among readings that are still equal it puts added and removed lines
 * last, so a method added below one that ends the same way is new from its first line to its end.
 * Time and memory grow with the product of the two lengths.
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
    // Added and removed lines are tried before a match: this walks from the end, so they land last.
    if (costs[at] === costs[at - 1] + edit) {
      fromSide -= 1;
    } else if (costs[at] === costs[at - width] + edit) {
      fromBase -= 1;
    } else {
      fromBase -= 1;
      fromSide -= 1;
      if (base[fromBase] === side[fromSide]) origins[fromSide] = fromBase;
    }
  }
  return origins;
}

export { alignToBase, NEW_LINE };
