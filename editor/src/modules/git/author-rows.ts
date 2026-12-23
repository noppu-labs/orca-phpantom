import { NOT_COMMITTED } from '../../../../src/constants/blame.ts';
import type { GitBlame } from '../../../../src/protocol.ts';
import type { LspSymbol } from '../language/lsp/lsp-convert.ts';

type AuthorMode = 'lines' | 'recent';

interface AuthorState {
  on: boolean;
  mode: AuthorMode;
}

interface AuthorRow {
  /** 1-based line the row sits above: the symbol's selectionRange start line + 1. */
  line: number;
  name: string;
  others: number;
  /** Every author with committed lines in the range, most lines first. */
  authors: { name: string; lines: number }[];
}

type Blame = Pick<GitBlame, 'authors' | 'lines' | 'times'>;

interface Tally {
  name: string;
  lines: number;
  newest: number;
}

/** LSP SymbolKind values. */
const SYMBOL_KIND = {
  class: 5,
  constructor: 9,
  enum: 10,
  function: 12,
  interface: 11,
  method: 6,
  struct: 23,
} as const;
const ROW_KINDS: ReadonlySet<number> = new Set(Object.values(SYMBOL_KIND));

// By code unit, not locale, so every machine picks the same name.
function byName(left: Tally, right: Tally): number {
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
}

const byLines = (left: Tally, right: Tally): number =>
  right.lines - left.lines || right.newest - left.newest || byName(left, right);
const byRecent = (left: Tally, right: Tally): number =>
  right.newest - left.newest || right.lines - left.lines || byName(left, right);

/** A sorted copy; the editor's TypeScript lib predates `toSorted`. */
function sorted<Item>(items: Iterable<Item>, compare: (left: Item, right: Item) => number): Item[] {
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts the copy made here
  return [...items].sort(compare);
}

/** Committed lines of `first`..`last` (1-based, inclusive, kept within the blame) per author, in the order `compare` ranks them. */
function tally(
  blame: Blame,
  first: number,
  last: number,
  compare: (left: Tally, right: Tally) => number
): Tally[] {
  const found = new Map<number, Tally>();
  const end = Math.min(last, blame.lines.length);
  for (let line = Math.max(first, 1); line <= end; line += 1) {
    const index = blame.lines[line - 1] ?? NOT_COMMITTED;
    const name = blame.authors[index];
    if (index < 0 || name === undefined) {
      continue;
    }
    const time = blame.times[line - 1] ?? 0;
    const entry = found.get(index);
    if (entry) {
      entry.lines += 1;
      entry.newest = Math.max(entry.newest, time);
    } else {
      found.set(index, { lines: 1, name, newest: time });
    }
  }
  return sorted(found.values(), compare);
}

function* walk(symbols: readonly LspSymbol[]): Generator<LspSymbol> {
  for (const symbol of symbols) {
    yield symbol;
    if (symbol.children) {
      yield* walk(symbol.children);
    }
  }
}

/** One row per outline symbol of a row kind (traits arrive as classes) with a committed line, sorted by line. */
function authorRows(symbols: readonly LspSymbol[], blame: Blame, mode: AuthorMode): AuthorRow[] {
  const rank = mode === 'recent' ? byRecent : byLines;
  const rows = new Map<number, AuthorRow>();
  for (const symbol of walk(symbols)) {
    if (!ROW_KINDS.has(symbol.kind)) {
      continue;
    }
    const range = symbol.range ?? symbol.location?.range;
    if (!range) {
      continue;
    }
    const first = range.start.line + 1;
    const last = Math.min(range.end.line + 1, blame.lines.length);
    const line = (symbol.selectionRange ?? range).start.line + 1;
    if (first > last || rows.has(line)) {
      continue;
    }
    const ranked = tally(blame, first, last, rank);
    const [top] = ranked;
    if (top === undefined) {
      continue;
    }
    rows.set(line, {
      authors: sorted(ranked, byLines).map((entry) => ({ lines: entry.lines, name: entry.name })),
      line,
      name: top.name,
      others: ranked.length - 1,
    });
  }
  return sorted(rows.values(), (first, second) => first.line - second.line);
}

const rowLabel = (row: AuthorRow): string =>
  row.others > 0 ? `${row.name} +${row.others}` : row.name;

/** The tooltip names this many authors at most, then says how many more there are. */
const TIP_MAX_AUTHORS = 15;

function rowTooltip(row: AuthorRow): string {
  const listed = row.authors
    .slice(0, TIP_MAX_AUTHORS)
    .map((author) => `${author.name}: ${author.lines} ${author.lines === 1 ? 'line' : 'lines'}`);
  const more = row.authors.length - listed.length;
  if (more > 0) listed.push(`and ${more} more`);
  return listed.join('\n');
}

export type { AuthorMode, AuthorRow, AuthorState };
export { authorRows, rowLabel, rowTooltip, TIP_MAX_AUTHORS };
