import { assert, test } from 'orca/testing';

import { liftInjections, parseGrammar, type RawGrammar } from '../../scripts/lift-injections.ts';

const SELECTOR = 'text.demo - meta.tag';
const grammar = (injections?: Record<string, unknown>): RawGrammar => ({
  displayName: 'Demo',
  ...(injections === undefined ? {} : { injections }),
  patterns: [{ include: 'text.html.basic' }],
  repository: { demo: { match: '@demo' } },
  scopeName: 'text.demo',
});

test('the injected rules follow the grammar own patterns, and injections is gone', () => {
  const lifted = liftInjections(
    grammar({ [SELECTOR]: { patterns: [{ include: '#demo' }, { match: 'x' }] } }),
    SELECTOR
  );
  assert.deepEqual(lifted.patterns, [
    { include: 'text.html.basic' },
    { include: '#demo' },
    { match: 'x' },
  ]);
  assert.equal('injections' in lifted, false);
});

test('every other key is kept as it was', () => {
  const lifted = liftInjections(grammar({ [SELECTOR]: { patterns: [] } }), SELECTOR);
  assert.deepEqual(lifted, {
    displayName: 'Demo',
    patterns: [{ include: 'text.html.basic' }],
    repository: { demo: { match: '@demo' } },
    scopeName: 'text.demo',
  });
});

test('the source grammar is not changed', () => {
  const source = grammar({ [SELECTOR]: { patterns: [{ include: '#demo' }] } });
  liftInjections(source, SELECTOR);
  assert.equal(source.patterns.length, 1);
  assert.ok('injections' in source);
});

test('a grammar whose injections changed shape is refused', () => {
  const rule = { patterns: [{ include: '#demo' }] };
  assert.throws(() => liftInjections(grammar(), SELECTOR), /expected one injection/u);
  assert.throws(() => liftInjections(grammar({}), SELECTOR), /expected one injection/u);
  assert.throws(
    () => liftInjections(grammar({ 'text.demo - comment': rule }), SELECTOR),
    /found \["text\.demo - comment"\]/u
  );
  assert.throws(
    () => liftInjections(grammar({ [SELECTOR]: rule, 'L:text.demo': rule }), SELECTOR),
    /expected one injection/u
  );
});

test('an injection without a patterns list is refused', () => {
  assert.throws(
    () => liftInjections(grammar({ [SELECTOR]: { match: 'x' } }), SELECTOR),
    /expected one injection/u
  );
});

test('a grammar file is read with every key it holds', () => {
  const source = '{"scopeName":"text.demo","patterns":[{"match":"x"}],"name":"demo"}';
  assert.deepEqual(parseGrammar(source), {
    name: 'demo',
    patterns: [{ match: 'x' }],
    scopeName: 'text.demo',
  });
});

test('a file that is not a grammar is refused', () => {
  assert.throws(() => parseGrammar('[]'), /not a JSON object/u);
  assert.throws(() => parseGrammar('{"scopeName":"text.demo"}'), /no scopeName or no patterns/u);
  assert.throws(() => parseGrammar('{"patterns":[]}'), /no scopeName or no patterns/u);
});
