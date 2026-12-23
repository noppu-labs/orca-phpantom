import { assert, test } from 'orca/testing';

import { mergeText } from '../../../../editor/src/modules/document/merge.ts';

// Why CPU time, not wall-clock: a busy runner stalls the process without the merge doing more work. A quadratic regression fails this budget; a hang is stopped only by the CI job's time limit.
const CPU_BUDGET_MS = 400;
const cpuMs = (): number => {
  const { system, user } = process.cpuUsage();
  return (system + user) / 1000;
};

test('takes the outside text when only the file changed', () => {
  assert.deepEqual(mergeText('a\nb\n', 'a\nB\n', 'a\nb\n'), { text: 'a\nB\n', conflicts: 0 });
});
test('keeps both when they touch different lines', () => {
  assert.deepEqual(mergeText('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nC\n'), {
    text: 'A\nb\nC\n',
    conflicts: 0,
  });
});
test('keeps both sides when an agent rewrites the lines being edited', () => {
  assert.deepEqual(mergeText('a\nb\nc\n', 'a\nB2\nc\n', 'a\nB1\nc\n'), {
    text: 'a\n<<<<<<< your unsaved edits\nB1\n=======\nB2\n>>>>>>> file on disk\nc\n',
    conflicts: 1,
  });
});
test('keeps the length when each side replaces a different one of several equal lines', () => {
  assert.deepEqual(mergeText('p\np\np\np\n', 'p\np\nOUT\np\n', 'MINE\np\np\np\n'), {
    text: 'MINE\np\nOUT\np\n',
    conflicts: 0,
  });
});
test('keeps an added line in its method when the file gains a method that ends the same way', () => {
  const [head, end] = ['class A\n{\n    function a()\n    {\n        return;\n', '    }\n'];
  const added = '\n    function b()\n    {\n        return;\n    }\n';
  assert.deepEqual(
    mergeText(`${head}${end}}\n`, `${head}${end}${added}}\n`, `${head}        log();\n${end}}\n`),
    { text: `${head}        log();\n${end}${added}}\n`, conflicts: 0 }
  );
});
test('merges an edited last line with a function added below it', () => {
  const added = '\nfunction b() {\n    y();\n}\n';
  assert.deepEqual(
    mergeText(
      'function a() {\n    x();\n}\n',
      `function a() {\n    x();\n}\n${added}`,
      'function a() {\n    w();\n}\n'
    ),
    { text: `function a() {\n    w();\n}\n${added}`, conflicts: 0 }
  );
});
test('treats the same change on both sides as no conflict', () => {
  assert.deepEqual(mergeText('a\n', 'b\n', 'b\n'), { text: 'b\n', conflicts: 0 });
});
test('merges a 1 MB file inside 400 ms of CPU time', () => {
  const base = Array.from({ length: 30_000 }, (_, i) => `line ${i} ${'x'.repeat(20)}\n`).join('');
  const mine = base.replace('line 10 ', 'line ten ');
  const outside = base.replace('line 29000 ', 'line 29k ');
  const started = cpuMs();
  const merged = mergeText(base, outside, mine);
  assert.ok(cpuMs() - started < CPU_BUDGET_MS);
  assert.equal(merged.conflicts, 0);
  assert.ok(merged.text.includes('line ten ') && merged.text.includes('line 29k '));
});

const big = (line: (i: number) => string): string =>
  Array.from({ length: 30_000 }, (_, i) => line(i)).join('');
const timed = (base: string, outside: string, mine: string) => {
  const started = cpuMs();
  const merged = mergeText(base, outside, mine);
  assert.ok(cpuMs() - started < CPU_BUDGET_MS);
  return merged;
};
test('keeps everything when the file is converted to CRLF while a line is edited', () => {
  const base = big((i) => `line ${i} ${'x'.repeat(20)}\n`);
  const mine = base.replace('line 10 ', 'line ten ');
  const outside = base.replaceAll('\n', '\r\n');
  const merged = timed(base, outside, mine);
  assert.ok(merged.conflicts > 0);
  assert.ok(
    merged.text.includes('line ten ') && merged.text.includes('line 29000 xxxxxxxxxxxxxxxxxxxx\r\n')
  );
});
test('keeps everything when every line is re-indented while a line is edited', () => {
  const base = big((i) => `line ${i} ${'x'.repeat(20)}\n`);
  const mine = base.replace('line 10 ', 'line ten ');
  const outside = base.replaceAll(/^/gmu, '    ');
  const merged = timed(base, outside, mine);
  assert.ok(merged.conflicts > 0);
  assert.ok(merged.text.includes('line ten ') && merged.text.includes('    line 29000 '));
});
test('keeps everything in a file of mostly repeated lines', () => {
  const base = big(() => '    $x = 1;                      \n');
  const mine = base.replace('$x = 1;', '$x = mine;');
  const at = base.lastIndexOf('$x = 1;');
  const outside = `${base.slice(0, at)}$x = outside;${base.slice(at + 7)}`;
  const merged = timed(base, outside, mine);
  assert.ok(merged.text.includes('$x = mine;') && merged.text.includes('$x = outside;'));
});
