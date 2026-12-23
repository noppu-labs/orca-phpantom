import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assert, test } from 'orca/testing';

const root = fileURLToPath(new URL('..', import.meta.url));

interface Diagnostic {
  code: string;
  filename: string;
  labels: { span: { line: number } }[];
}

/** The imports lint refuses, as `file: import`, when each file under editor/src holds only these imports. */
function refused(files: Record<string, string[]>): Set<string> {
  const folder = mkdtempSync(join(tmpdir(), 'import-rules-'));
  try {
    const config = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8')) as object;
    // Why: type-aware lint starts a second program that oxlint finds only under npm, and these rules need no types.
    writeFileSync(
      join(folder, '.oxlintrc.json'),
      JSON.stringify({ ...config, options: { typeAware: false } })
    );
    for (const [file, imports] of Object.entries(files)) {
      const path = join(folder, 'editor/src', file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, imports.map((from) => `import '${from}';\n`).join(''));
    }
    const { stdout } = spawnSync(
      process.execPath,
      [join(root, 'node_modules/oxlint/bin/oxlint'), '--format=json'],
      { cwd: folder, encoding: 'utf8' }
    );
    const { diagnostics } = JSON.parse(stdout) as { diagnostics: Diagnostic[] };
    return new Set(
      diagnostics
        .filter(({ code }) => code === 'eslint(no-restricted-imports)')
        .map(({ filename, labels }) => {
          const file = filename.replaceAll('\\', '/').replace('editor/src/', '');
          return `${file}: ${files[file][labels[0].span.line - 1]}`;
        })
    );
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
}

const listed = (files: Record<string, string[]>): Set<string> =>
  new Set(
    Object.entries(files).flatMap(([file, imports]) => imports.map((from) => `${file}: ${from}`))
  );

test('lint refuses an import against the layers, in each of them', () => {
  const bad = {
    'attach.ts': ['monaco-editor/editor'],
    'modules/bridge/bridge.ts': ['monaco-editor', '../../editor.ts'],
    'modules/document/sync.ts': ['../../main.ts', '../language/reading.ts'],
    'modules/git/author-lens.ts': ['../../attach.js', '../language/outline/outline-note.ts'],
    'modules/language/lsp/shared.ts': ['monaco-editor/editor', '../../../attach.ts'],
    'modules/language/outline/provider.ts': ['monaco-editor/editor', '../../../editor.ts'],
    'platform/monaco/languages/blade.ts': ['monaco-editor/editor', '../../../editor.ts'],
    'platform/monaco/monaco.ts': ['../../modules/bridge/bridge.ts', '../../attach.ts'],
    'platform/monaco/theme.ts': ['monaco-editor/editor', '../../modules/git/author-rows.ts'],
    'platform/orca/settings.ts': ['monaco-editor/editor', '../../modules/bridge/bridge.ts'],
    'platform/page/notes.ts': ['../../modules/language/lsp/shared.ts', '../../editor.ts'],
  };
  assert.deepEqual(refused(bad), listed(bad));
});

test('lint allows the imports the layers are built from', () => {
  const good = {
    'attach.ts': ['./modules/language/outline/outline-note.ts', './platform/page/notes.ts'],
    'main.ts': ['./attach.ts', './editor.ts'],
    'modules/git/author-lens.ts': ['../bridge/bridge.ts', '../language/lsp/lsp-convert.ts'],
    'modules/language/outline/provider.ts': ['../lsp/shared.ts', '../../bridge/bridge.ts'],
    'modules/language/reading.ts': ['./lsp/shared.ts', '../../platform/monaco/monaco.ts'],
    'platform/monaco/editor.worker.ts': ['monaco-editor/editor/editor.worker'],
    'platform/monaco/monaco.ts': ['monaco-editor/editor', './labels.ts'],
  };
  assert.deepEqual(refused(good), new Set());
});
