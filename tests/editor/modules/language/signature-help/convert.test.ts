import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseSignatureHelp,
  toSignatureHelp,
} from '../../../../../editor/src/modules/language/signature-help/convert.ts';

const bare = { label: 'f()' };

test('parseSignatureHelp takes signatures with offsets or texts for their parameters, as sent', () => {
  for (const help of [
    { signatures: [bare] },
    {
      activeParameter: 0,
      activeSignature: 1,
      signatures: [
        bare,
        {
          activeParameter: 1,
          documentation: { kind: 'markdown', value: 'd' },
          label: 'g($a, $b)',
          parameters: [{ documentation: 'a', label: [2, 4] }, { label: '$b' }],
        },
      ],
    },
    {
      activeParameter: null,
      activeSignature: null,
      signatures: [{ ...bare, activeParameter: null, documentation: null, parameters: null }],
    },
  ]) {
    assert.equal(parseSignatureHelp(help), help);
  }
});

// Why all of it: leaving one signature out would shift the one `activeSignature` points at.
test('signature help with one malformed part is none', () => {
  for (const broken of [
    {},
    { signatures: null },
    { signatures: [] },
    { signatures: 'f()' },
    { signatures: [bare, {}] },
    { signatures: [bare, null] },
    { signatures: [bare], activeSignature: '0' },
    { signatures: [bare], activeParameter: '0' },
    { signatures: [{ ...bare, activeParameter: '0' }] },
    { signatures: [{ ...bare, documentation: 7 }] },
    { signatures: [{ ...bare, parameters: {} }] },
    { signatures: [{ ...bare, parameters: [{ label: [1] }] }] },
    { signatures: [{ ...bare, parameters: [{ label: [1, '2'] }] }] },
    { signatures: [{ ...bare, parameters: [{}] }] },
    { signatures: [{ ...bare, parameters: [{ documentation: 7, label: '$a' }] }] },
  ]) {
    assert.equal(parseSignatureHelp(broken), null, JSON.stringify(broken));
  }
  for (const odd of [null, undefined, true, 'abc', 3, []]) {
    assert.equal(parseSignatureHelp(odd), null);
  }
});

test('null fields read as missing ones', () => {
  assert.deepEqual(
    toSignatureHelp({
      activeParameter: null,
      activeSignature: null,
      signatures: [{ ...bare, activeParameter: null, documentation: null, parameters: null }],
    }),
    {
      activeParameter: 0,
      activeSignature: 0,
      signatures: [{ documentation: undefined, label: 'f()', parameters: [] }],
    }
  );
});
