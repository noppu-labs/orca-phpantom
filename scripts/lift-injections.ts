import { isRecord } from '../src/utils/json.ts';

/** A TextMate grammar as tm-grammars ships it: the keys this script reads, and whatever else the file holds. */
interface RawGrammar {
  [key: string]: unknown;
  patterns: unknown[];
  scopeName: string;
}

/**
 * The selector Laravel's Blade grammar injects its rules under. The first clause is the root of a Blade file
 * outside tags, which the lift covers. The two `L:` clauses reach into HTML tags and embedded JavaScript, which
 * it does not.
 */
const BLADE_INJECTION_SELECTOR =
  'text.html.php.blade - (meta.embedded | meta.tag | comment.block.blade), ' +
  'L:(text.html.php.blade meta.tag - (comment.block.blade | meta.embedded.block.blade)), ' +
  'L:(source.js.embedded.html - (comment.block.blade | meta.embedded.block.blade))';

/** Reads a grammar file's text. Throws when it has no scope name or no patterns. */
function parseGrammar(source: string): RawGrammar {
  const grammar: unknown = JSON.parse(source);
  if (!isRecord(grammar)) throw new Error('the grammar is not a JSON object');
  const { patterns, scopeName } = grammar;
  if (typeof scopeName !== 'string' || !Array.isArray(patterns)) {
    throw new TypeError('the grammar has no scopeName or no patterns');
  }
  return { ...grammar, patterns, scopeName };
}

/**
 * Moves a grammar's one injection into its top-level patterns and drops `injections`.
 * Why: Orca loads only `scopeName`, `patterns` and `repository` from a plugin grammar, and Laravel's Blade grammar
 * keeps every Blade rule in `injections`, so unlifted it would colour a template as plain HTML.
 * Why after the grammar's own patterns: TextMate lets a grammar rule win over an injected one that starts at the
 * same place, and the first pattern in a list wins the same way.
 * Throws when the injections are not the single selector expected, so a package bump that reshapes them fails the
 * build and someone looks at what the new selector needs.
 */
function liftInjections(grammar: RawGrammar, selector: string): RawGrammar {
  const { injections, ...rest } = grammar;
  const selectors = isRecord(injections) ? Object.keys(injections) : [];
  const injected = isRecord(injections) ? injections[selector] : undefined;
  const lifted: unknown = isRecord(injected) ? injected.patterns : undefined;
  if (selectors.length !== 1 || !Array.isArray(lifted)) {
    throw new Error(
      `${grammar.scopeName}: expected one injection, ${JSON.stringify(selector)}, found ${JSON.stringify(selectors)}`
    );
  }
  const patterns: unknown[] = lifted;
  return { ...rest, patterns: [...grammar.patterns, ...patterns] };
}

export { BLADE_INJECTION_SELECTOR, liftInjections, parseGrammar };
export type { RawGrammar };
