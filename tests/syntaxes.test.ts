import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assert, test } from 'orca/testing';

const MiB = 1024 * 1024;
const MAX_SYNTAXES = 16;
const MAX_TYPED_PAIR = 8;
const BLADE = 'text.html.php.blade';
// Scopes the grammars include that this plugin does not ship. Orca leaves those regions plain.
const OUTSIDE_SCOPES = ['text.xml'];
const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string): string => readFileSync(root + path, 'utf8');

interface Rule {
  [key: string]: unknown;
  include?: string;
  repository?: Record<string, Rule>;
}
interface Grammar extends Rule {
  patterns: Rule[];
  scopeName: string;
}
interface Syntax {
  configuration?: string;
  extensions?: string[];
  filenames?: string[];
  id: string;
  path: string;
  scopeName: string;
}
interface Pair {
  close: string;
  open: string;
}

const manifest: { contributes: { syntaxes: Syntax[] } } = JSON.parse(read('orca-plugin.json'));
const { syntaxes } = manifest.contributes;
const grammars = new Map<string, Grammar>(
  syntaxes.map((syntax) => [syntax.scopeName, JSON.parse(read(syntax.path))])
);
const blade = grammars.get(BLADE);

test('only Blade claims files, so no helper grammar takes over another file', () => {
  for (const syntax of syntaxes) {
    const claims = [...(syntax.extensions ?? []), ...(syntax.filenames ?? [])];
    assert.deepEqual(claims, syntax.scopeName === BLADE ? ['.blade.php'] : [], syntax.id);
  }
});

test('the syntaxes stay inside Orca limits and match their manifest entries', () => {
  assert.ok(syntaxes.length <= MAX_SYNTAXES, `${syntaxes.length} syntaxes`);
  for (const syntax of syntaxes) {
    assert.ok(statSync(root + syntax.path).size <= MiB, `${syntax.path} is over 1 MiB`);
    assert.equal(grammars.get(syntax.scopeName)?.scopeName, syntax.scopeName, syntax.path);
  }
});

test('the Blade grammar carries its rules in patterns, where Orca reads them', () => {
  assert.ok(blade);
  assert.equal('injections' in blade, false);
  assert.ok(blade.patterns.some((rule) => rule.include === '#blade'));
  assert.ok(blade.patterns.some((rule) => rule.include === 'text.html.derivative'));
});

/** Every include in a grammar, with the repositories in reach of it, innermost first. */
function includes(
  rule: unknown,
  reach: Record<string, Rule>[]
): [string, Record<string, Rule>[]][] {
  if (Array.isArray(rule)) return rule.flatMap((item) => includes(item, reach));
  if (typeof rule !== 'object' || rule === null) return [];
  const { include, repository } = rule as Rule;
  const inner = repository === undefined ? reach : [repository, ...reach];
  return [
    ...(typeof include === 'string'
      ? ([[include, inner]] as [string, Record<string, Rule>[]][])
      : []),
    ...Object.values(rule).flatMap((value) => includes(value, inner)),
  ];
}

test('every include resolves to a grammar in this plugin, or is a scope known to stay plain', () => {
  const broken: string[] = [];
  const outside = new Set<string>();
  for (const [scopeName, grammar] of grammars) {
    for (const [include, reach] of includes(grammar, [])) {
      if (include === '$self' || include === '$base') continue;
      const [scope = '', key] = include.split('#');
      const target = scope === '' ? undefined : grammars.get(scope);
      if (scope !== '' && target === undefined) outside.add(scope);
      else if (scope === '' && !reach.some((repository) => Object.hasOwn(repository, key ?? ''))) {
        broken.push(`${scopeName}: ${include}`);
      } else if (
        target !== undefined &&
        key !== undefined &&
        !Object.hasOwn(target.repository ?? {}, key)
      ) {
        broken.push(`${scopeName}: ${include}`);
      }
    }
  }
  assert.deepEqual(broken, []);
  assert.deepEqual([...outside], OUTSIDE_SCOPES);
});

test('the Blade configuration types only pairs short enough for Orca', () => {
  const path = syntaxes.find((syntax) => syntax.scopeName === BLADE)?.configuration;
  assert.ok(path !== undefined);
  const configuration: {
    autoClosingPairs: Pair[];
    comments: { blockComment: [string, string] };
    surroundingPairs: Pair[];
  } = JSON.parse(read(path));
  assert.deepEqual(configuration.comments.blockComment, ['{{--', '--}}']);
  for (const pair of [...configuration.autoClosingPairs, ...configuration.surroundingPairs]) {
    assert.ok(pair.open.length <= MAX_TYPED_PAIR && pair.close.length <= MAX_TYPED_PAIR);
  }
});

test('the copied grammars come from the tm-grammars version package.json pins, with their licences', () => {
  const pinned: { devDependencies: Record<string, string> } = JSON.parse(read('package.json'));
  const notice = read('syntaxes/tm-grammars/NOTICE');
  const version = pinned.devDependencies['tm-grammars'];
  assert.ok(notice.startsWith(`TextMate grammars copied from tm-grammars ${version}\n`));
  const licensed = new Set(
    [...notice.matchAll(/^Files: +(?<files>.+)$/gmu)].flatMap((match) =>
      (match.groups?.files ?? '').split(', ')
    )
  );
  const copied = syntaxes.map((syntax) => syntax.path.slice(syntax.path.lastIndexOf('/') + 1));
  assert.deepEqual(
    copied.filter((file) => !licensed.has(file)),
    []
  );
  assert.equal(licensed.size, copied.length);
});
