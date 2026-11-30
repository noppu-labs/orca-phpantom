import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BYTES_PER_KIB } from '../src/constants/units.ts';
import { isRecord } from '../src/utils/json.ts';
import { BLADE_INJECTION_SELECTOR, liftInjections, parseGrammar } from './lift-injections.ts';

// Copies the TextMate grammars the manifest names from the tm-grammars package into syntaxes/tm-grammars, with the licences of the ones copied.
// Orca installs a plugin as files with no node_modules, so the grammars ship prebuilt.
// Run `npm run build` after bumping tm-grammars and commit the result; CI rebuilds and fails when the folder differs.

const OUT = 'syntaxes/tm-grammars';
const BLADE_SCOPE = 'text.html.php.blade';
const MAX_GRAMMAR_BYTES = BYTES_PER_KIB * BYTES_PER_KIB;
const MAX_SYNTAXES = 16;
const RULE_WIDTH = 105;
const SECTION_RULE = `${'='.repeat(RULE_WIDTH)}\n`;

interface Syntax {
  file: string;
  scopeName: string;
}

const pluginDir = fileURLToPath(new URL('..', import.meta.url));
const packageDir = join(pluginDir, 'node_modules/tm-grammars');
const outDir = join(pluginDir, OUT);
const text = (path: string): string => readFileSync(path, 'utf8');
const json = (path: string): unknown => JSON.parse(text(path));
const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The manifest's syntaxes whose grammar lives in the output folder: the list of files to copy. */
const syntaxes: Syntax[] = list(
  field(field(json(join(pluginDir, 'orca-plugin.json')), 'contributes'), 'syntaxes')
).flatMap((syntax) => {
  const path = field(syntax, 'path');
  const scopeName = field(syntax, 'scopeName');
  return typeof path === 'string' && typeof scopeName === 'string' && path.startsWith(`${OUT}/`)
    ? [{ file: basename(path), scopeName }]
    : [];
});
const packageVersion = String(field(json(join(packageDir, 'package.json')), 'version'));

rmSync(outDir, { force: true, recursive: true });
mkdirSync(outDir, { recursive: true });

const problems: string[] = [];
let total = 0;
for (const { file, scopeName } of syntaxes) {
  const source = text(join(packageDir, 'grammars', file));
  const grammar = parseGrammar(source);
  if (grammar.scopeName !== scopeName) {
    problems.push(`${file} has scope ${grammar.scopeName}, the manifest says ${scopeName}`);
  }
  // Why only Blade: its rules live in `injections`.
  // The HTML grammars inject one rule that marks a stray `<` as invalid, and losing that costs nothing.
  const output =
    grammar.scopeName === BLADE_SCOPE
      ? `${JSON.stringify(liftInjections(grammar, BLADE_INJECTION_SELECTOR))}\n`
      : source;
  const bytes = Buffer.byteLength(output);
  if (bytes > MAX_GRAMMAR_BYTES) problems.push(`${file} is over 1 MiB (${bytes} bytes)`);
  total += bytes;
  writeFileSync(join(outDir, file), output);
}
if (syntaxes.length === 0) problems.push(`the manifest names no grammar under ${OUT}`);
if (syntaxes.length > MAX_SYNTAXES) {
  problems.push(`${syntaxes.length} syntaxes, more than ${MAX_SYNTAXES}`);
}

// Why not the whole NOTICE: the package's file holds the licence of every grammar it ships, 690 KiB of them.
// Keep the sections of the files copied here, each listing only those files.
const unlicensed = new Set(syntaxes.map((syntax) => syntax.file));
const sections = text(join(packageDir, 'NOTICE'))
  .split(SECTION_RULE)
  .slice(1)
  .flatMap((section) => {
    const end = section.indexOf('\n');
    const [label = '', files = ''] = section.slice(0, end).split(/:\s+/u);
    const kept = files.split(', ').filter((file) => unlicensed.has(file));
    for (const file of kept) unlicensed.delete(file);
    return label === 'Files' && kept.length > 0
      ? [`Files:   ${kept.join(', ')}${section.slice(end).trimEnd()}\n\n`]
      : [];
  });
for (const file of unlicensed) {
  problems.push(`the NOTICE of tm-grammars names no licence for ${file}`);
}

const notice = [
  `TextMate grammars copied from tm-grammars ${packageVersion}\n` +
    '(https://github.com/shikijs/textmate-grammars-themes) by scripts/build-syntaxes.ts.\n' +
    'blade.json is changed: its injected rules are moved into its top-level patterns.\n\n' +
    'tm-grammars itself is released under this licence:\n\n' +
    `${text(join(packageDir, 'LICENSE')).trimEnd()}\n\n` +
    'Each grammar keeps the licence of the project it comes from, as recorded in the NOTICE file\n' +
    'of tm-grammars:\n\n',
  ...sections,
].join(SECTION_RULE);
// Why trimEnd: the last section ends with the blank line that separates sections, and the file ends with one newline.
writeFileSync(join(outDir, 'NOTICE'), `${notice.trimEnd()}\n`);

// oxlint-disable-next-line eslint/no-console -- the build script reports the grammar size to the terminal that ran it
console.log(
  `${OUT}: ${(total / BYTES_PER_KIB).toFixed(0)} KiB in ${syntaxes.length} grammars from tm-grammars ${packageVersion}`
);
if (problems.length > 0) {
  // oxlint-disable-next-line eslint/no-console -- the build script names what is wrong with the grammars before it exits 1
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
