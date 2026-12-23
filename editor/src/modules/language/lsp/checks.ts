// The checks every parse is made of. PHPantom's answers are JSON nobody typed: a parse looks at each field the editor reads before anything takes it as the type LSP gives it.

/** `null` where LSP leaves a field out says the same as leaving it out. */
const isAbsent = (value: unknown): value is null | undefined =>
  value === null || value === undefined;

/** Whether an optional field is absent or passes `check`. */
const optional = (value: unknown, check: (value: unknown) => boolean): boolean =>
  isAbsent(value) || check(value);

const isString = (value: unknown): value is string => typeof value === 'string';

/** Whether an optional text says anything: an empty one is left out as an absent one is. */
const hasText = (value: string | null | undefined): value is string =>
  !isAbsent(value) && value !== '';

const isNumber = (value: unknown): value is number => Number.isFinite(value);

/** Whether `value` is a list whose every entry passes `check`. */
const isListOf = (value: unknown, check: (entry: unknown) => boolean): boolean =>
  Array.isArray(value) && value.every((entry) => check(entry));

export { hasText, isAbsent, isListOf, isNumber, isString, optional };
