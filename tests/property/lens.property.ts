import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lensTargets } from '../../editor/src/modules/language/code-lenses/convert.ts';
import { fc } from './setup.ts';

const DOCUMENT = 'file:///w/app/A.php';
const position = fc.record({ character: fc.nat(), line: fc.nat() });
const range = fc.record({ end: position, start: position });
const place = fc.record({
  range,
  uri: fc.constantFrom(DOCUMENT, 'file:///w/app/B.php', 'file:///w/vendor/C.php'),
});
// What a server may put where a place belongs: a location, a location link, or anything else JSON holds.
const argument = fc.oneof(
  fc.constantFrom(DOCUMENT, 'file:///w/app/B.php'),
  position,
  fc.array(
    fc.oneof(place, fc.record({ targetRange: range, targetUri: fc.string() }), fc.jsonValue())
  ),
  fc.jsonValue()
);
// The shape that leads somewhere, with places of any kind: where a malformed place would be read.
const listed = fc.tuple(
  fc.constantFrom(DOCUMENT, 'file:///w/app/B.php'),
  position,
  fc.array(
    fc.oneof(
      place,
      fc.record({ targetRange: range, targetUri: fc.string() }),
      fc.record({ range: fc.jsonValue(), uri: fc.jsonValue() }),
      fc.jsonValue()
    )
  )
);
const command = fc.record({
  arguments: fc.option(fc.oneof(listed, fc.array(argument, { maxLength: 4 })), { nil: undefined }),
  command: fc.constantFrom('editor.action.showReferences', 'editor.action.peekLocations', '', 'x'),
  title: fc.string(),
});

test('a lens command of any shape either leads somewhere or is text; it never throws', async () => {
  await fc.assert(
    fc.property(command, (input) => {
      const targets = lensTargets(input, DOCUMENT);
      if (targets === null) return;
      assert.ok(targets.locations.length > 0);
      for (const location of targets.locations) {
        assert.equal(typeof location.uri, 'string');
        assert.equal(typeof location.range.startLineNumber, 'number');
      }
    })
  );
});

test('places listed for this document are all kept, in order, from the position the command names', async () => {
  await fc.assert(
    fc.property(position, fc.array(place, { minLength: 1 }), (start, places) => {
      const targets = lensTargets(
        {
          arguments: [DOCUMENT, start, places],
          command: 'editor.action.showReferences',
          title: 't',
        },
        DOCUMENT
      );
      assert.deepEqual(targets?.anchor, {
        column: start.character + 1,
        lineNumber: start.line + 1,
      });
      assert.deepEqual(
        targets?.locations.map((location) => location.uri),
        places.map((item) => item.uri)
      );
    })
  );
});
