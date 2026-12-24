import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/** The imports lint refuses, as `file: import`, when each file under `source` holds only these imports. */
function refused(files: Record<string, string[]>, source = 'editor/src'): Set<string> {
  const folder = mkdtempSync(join(tmpdir(), 'import-rules-'));
  try {
    const config = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8')) as object;
    // Why: type-aware lint starts a second program that oxlint finds only under npm, and these rules need no types.
    writeFileSync(
      join(folder, '.oxlintrc.json'),
      JSON.stringify({ ...config, options: { typeAware: false } })
    );
    for (const [file, imports] of Object.entries(files)) {
      const path = join(folder, source, file);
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
          const file = filename.replaceAll('\\', '/').replace(`${source}/`, '');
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
    'modules/document/sync.ts': ['../../main.ts', '../language/register.ts'],
    'modules/git/author-lens.ts': ['../../attach.js', '../language/outline/outline-note.ts'],
    'modules/language/code-lenses/parts/link.ts': ['../../navigation/peek.ts', '../../register.ts'],
    'modules/language/code-lenses/provider.ts': [
      '../navigation/peek.ts',
      '../register.ts',
      '../../language/hover/convert.ts',
    ],
    'modules/language/lsp/shared.ts': [
      'monaco-editor/editor',
      '../../../attach.ts',
      '../outline/convert.ts',
    ],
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
    'modules/git/author-lens.ts': ['../bridge/bridge.ts', '../language/lsp/symbols.ts'],
    'modules/language/outline/provider.ts': ['../lsp/shared.ts', '../../bridge/bridge.ts'],
    'modules/document/model-source.ts': ['../bridge/bridge.ts', '../language/lsp/positions.ts'],
    'modules/language/hover/provider.ts': ['../lsp/feature.ts', './convert.ts'],
    'modules/language/register.ts': [
      './hover/provider.ts',
      './lsp/feature.ts',
      '../../platform/monaco/monaco.ts',
    ],
    'platform/monaco/editor.worker.ts': ['monaco-editor/editor/editor.worker'],
    'platform/monaco/monaco.ts': ['monaco-editor/editor', './labels.ts'],
  };
  assert.deepEqual(refused(good), new Set());
});

test("lint keeps the worker's layers pointing down", () => {
  const bad = {
    'constants/units.ts': ['../services/status.ts', 'node:path'],
    'controllers/git.ts': ['../main.ts'],
    'services/lifecycle.ts': ['../main.ts', '../controllers/commands.ts'],
    'services/documents/registry.ts': ['../../main.js', '../../controllers/documents.ts'],
    'utils/uri.ts': ['../main.ts', '../controllers/git.ts', '../services/status.ts', 'node:url'],
  };
  assert.deepEqual(refused(bad, 'src'), listed(bad));
  const good = {
    'controllers/git.ts': ['../protocol.ts', '../services/document-git.ts'],
    'main.ts': ['./controllers/git.ts', './services/lifecycle.ts'],
    'services/documents/registry.ts': ['node:crypto', './editor-posts.ts', '../../utils/uri.ts'],
    'utils/language.ts': ['../constants/languages.ts', '../protocol.ts'],
  };
  assert.deepEqual(refused(good, 'src'), new Set());
});

// Why: the rule names each feature, because oxlint has no pattern for "any folder but lsp/". A feature added without its name there could be imported by the others.
test('lint knows every language feature', () => {
  const features = readdirSync(join(root, 'editor/src/modules/language'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'lsp')
    .map((entry) => `../${entry.name}/convert.ts`);
  assert.ok(features.length > 10);
  const files = { 'modules/language/lsp/shared.ts': features };
  assert.deepEqual(refused(files), listed(files));
});
