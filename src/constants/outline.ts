// How deep an outline the worker sends and the editor reads.
// Orca refuses a message nested deeper than 100 (see src/utils/size.ts). In an outline answer `{ result: [symbol] }` a symbol at level L sits at depth 1 + 2L, since each level adds the symbol and the `children` array that holds it, and its `range.start` sits two deeper.
// So 32 levels reach depth 67, which leaves room for whatever Orca wraps the answer in. PHPantom 1.1.0 nests two levels (a class and its members); 32 is a generous bound.
const MAX_OUTLINE_DEPTH = 32;

export { MAX_OUTLINE_DEPTH };
