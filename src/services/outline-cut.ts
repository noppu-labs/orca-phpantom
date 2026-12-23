// An outline too big for Orca, cut to its leading symbols in the order PHPantom lists them.
// The outline is a tree: one class with thousands of methods is a single top-level item, so cutting top-level items alone would keep nothing.
// The cut is a prefix of the depth-first walk, so every kept symbol's parents are kept too and the tree stays valid.

import { ORCA_ARRAY_BYTES, ORCA_SLOT_BYTES } from '../constants/orca-measure.ts';
import { MAX_OUTLINE_DEPTH } from '../constants/outline.ts';
import { isRecord } from '../utils/json.ts';
import { orcaSize, type Size } from '../utils/size.ts';

interface Cut {
  kept: unknown[];
  /** How many symbols, children included, the cut left out. */
  dropped: number;
}

interface Parent {
  /** The kept copy of the symbol, which gets a `children` list with its first kept child. */
  copy: Record<string, unknown>;
  /** The kept children, once there is one. */
  children: unknown[] | null;
  /** The level of the symbol's children, 2 for a top-level symbol's. */
  level: number;
}

const CHILDREN_KEY = 'children';
const CHILDREN_KEY_BYTES = new TextEncoder().encode(CHILDREN_KEY).byteLength;
// The key's slot and name, and the empty array it holds: what the first kept child of a symbol adds before its own size.
const FIRST_CHILD_BYTES = ORCA_SLOT_BYTES + CHILDREN_KEY_BYTES + ORCA_ARRAY_BYTES;

const childrenOf = (item: unknown): unknown[] =>
  isRecord(item) && Array.isArray(item[CHILDREN_KEY]) ? item[CHILDREN_KEY] : [];

/** How many symbols the list holds, children included; a loop, so a deep tree cannot overflow the stack. */
function countSymbols(list: unknown[]): number {
  let count = 0;
  const pending: unknown[][] = [list];
  for (let next = pending.pop(); next; next = pending.pop()) {
    count += next.length;
    for (const item of next) {
      const children = childrenOf(item);
      if (children.length > 0) pending.push(children);
    }
  }
  return count;
}

/** How many levels the outline nests, 1 for a flat list; a loop, like countSymbols. */
function outlineDepth(list: unknown[]): number {
  let deepest = 0;
  const pending: { items: unknown[]; level: number }[] = [{ items: list, level: 1 }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (next.items.length > 0) deepest = Math.max(deepest, next.level);
    for (const item of next.items) {
      const children = childrenOf(item);
      if (children.length > 0) pending.push({ items: children, level: next.level + 1 });
    }
  }
  return deepest;
}

/** The symbol without its children, which are measured and kept one at a time. */
function withoutChildren(item: unknown): unknown {
  if (!isRecord(item) || !Array.isArray(item[CHILDREN_KEY])) return item;
  const { [CHILDREN_KEY]: _children, ...rest } = item;
  return rest;
}

/**
 * The leading symbols of `list` in the order PHPantom lists them, depth first, that fit in `limit` beside `envelope`, the answer measured with an empty list.
 * A kept symbol keeps the children that fit; its `children` key stays out when none do.
 * Levels past `maxDepth` are left out whatever their size, since Orca refuses a message nested too deep.
 */
function cutOutline(
  list: unknown[],
  envelope: Size,
  limit: Size,
  maxDepth: number = MAX_OUTLINE_DEPTH
): Cut {
  const kept: unknown[] = [];
  let { bytes } = envelope;
  let { objects } = envelope;
  const stack: { item: unknown; parent: Parent | null }[] = [];
  const pushAll = (items: unknown[], parent: Parent | null): void => {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      stack.push({ item: items[index], parent });
    }
  };
  pushAll(list, null);
  let count = 0;
  for (let next = stack.pop(); next; next = stack.pop()) {
    const { item, parent } = next;
    const shallow = withoutChildren(item);
    const own = orcaSize(shallow);
    const first = parent !== null && parent.children === null;
    const cost = ORCA_SLOT_BYTES + own.bytes + (first ? FIRST_CHILD_BYTES : 0);
    const added = own.objects + (first ? 1 : 0);
    if (bytes + cost > limit.bytes || objects + added > limit.objects) break;
    bytes += cost;
    objects += added;
    count += 1;
    const copy: unknown = isRecord(shallow) ? { ...shallow } : shallow;
    if (parent === null) {
      kept.push(copy);
    } else {
      parent.children ??= [];
      parent.children.push(copy);
      if (first) parent.copy[CHILDREN_KEY] = parent.children;
    }
    const level = parent === null ? 2 : parent.level + 1;
    if (isRecord(copy) && level <= maxDepth) {
      pushAll(childrenOf(item), { children: null, copy, level });
    }
  }
  return { dropped: countSymbols(list) - count, kept };
}

export { countSymbols, cutOutline, outlineDepth };
export type { Cut };
