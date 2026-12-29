import assert from 'node:assert/strict';
import { test } from 'node:test';

import { languageOfName } from '../../src/utils/language.ts';
import { anyText, fc } from './setup.ts';

test('any name ending .twig after something is twig', async () => {
  await fc.assert(
    fc.property(anyText({ minLength: 1 }), (stem) => {
      assert.equal(languageOfName(`${stem}.twig`), 'twig');
    })
  );
});

test('a name ending .blade.php is blade, never php', async () => {
  await fc.assert(
    fc.property(anyText(), (stem) => {
      assert.equal(languageOfName(`${stem}.blade.php`), 'blade');
    })
  );
});

// ASCII only: outside it a change of case is not always reversible (dotless ı upper-cases to I), so the rule does not hold for every name.
test('the case of an ASCII name does not change its language', async () => {
  await fc.assert(
    fc.property(
      fc.oneof(
        fc.string({ unit: 'binary-ascii' }),
        fc
          .tuple(
            fc.string({ unit: 'binary-ascii' }),
            fc.constantFrom(
              '.twig',
              '.html.twig',
              '.blade.php',
              '.php',
              '.module',
              '.html',
              '.TwIg'
            )
          )
          .map(([stem, suffix]) => stem + suffix)
      ),
      (name) => {
        assert.equal(languageOfName(name.toUpperCase()), languageOfName(name.toLowerCase()));
      }
    )
  );
});
