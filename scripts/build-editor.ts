// Adapted from actus7/orca-autocomplete editor/build.mjs @ da5a680 (MIT). See THIRD_PARTY_NOTICES.md.
// Builds the editor into editor/dist: Orca installs a plugin as files and runs it with no network and no node_modules, so Monaco and our code ship prebuilt.
// Run `npm run build` after changing editor/src and commit the result; CI rebuilds and fails when editor/dist differs.

import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, type BuildOptions, type Plugin } from 'esbuild';

import { BYTES_PER_KIB } from '../src/constants/units.ts';

const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;
const MAX_FILE_MIB = 10;
const MAX_FILE_BYTES = MAX_FILE_MIB * BYTES_PER_MIB;
const MAX_FILES = 200;

// Why a fixed working directory and relative paths: the output must not depend on where it is run from.
const pluginDir = fileURLToPath(new URL('..', import.meta.url));
const dist = join(pluginDir, 'editor/dist');

rmSync(dist, { force: true, recursive: true });
// Why: Monaco imports its own copy of DOMPurify (vs/base/browser/dompurify/dompurify.js), pinned to the version in its package.json.
// This sends that import to the dompurify package this repository pins, so a fix reaches the bundle without waiting for a Monaco release.
let redirected = 0;
const stockDompurify: Plugin = {
  name: 'stock-dompurify',
  setup(pluginBuild) {
    // oxlint-disable-next-line eslint/require-unicode-regexp -- esbuild compiles the filter as a Go regular expression, which rejects the u flag
    pluginBuild.onResolve({ filter: /^\.\/dompurify\/dompurify\.js$/ }, async (args) => {
      if (!args.importer.replaceAll('\\', '/').includes('/node_modules/monaco-editor/')) {
        return null;
      }
      const found = await pluginBuild.resolve('dompurify', {
        kind: 'import-statement',
        resolveDir: pluginDir,
      });
      if (found.errors.length > 0) {
        return { errors: found.errors };
      }
      redirected += 1;
      return { path: found.path };
    });
  },
};
const shared: BuildOptions = {
  absWorkingDir: pluginDir,
  bundle: true,
  format: 'esm',
  loader: { '.ttf': 'dataurl' },
  logLevel: 'warning',
  minify: true,
  outdir: 'editor/dist',
  plugins: [stockDompurify],
  target: 'es2022',
};
await build({
  ...shared,
  chunkNames: 'chunks/[name]-[hash]',
  entryPoints: { main: 'editor/src/main.ts' },
  splitting: true,
});
// Why a second build: the worker is loaded on its own and must not depend on the page's chunks.
await build({
  ...shared,
  entryPoints: { 'editor.worker': 'editor/src/platform/monaco/editor.worker.ts' },
});

// Why: esbuild also writes the CSS of a split chunk to chunks/*.css, but no page loads those files.
// One that only repeats main.css is deleted. One with rules of its own fails the build, because its styles would never apply.
const fragments = (path: string): string[] =>
  readFileSync(path, 'utf8')
    .split('}')
    .map((fragment) => fragment.trim())
    .filter(Boolean);
const pageRules = new Set(fragments(join(dist, 'main.css')));
const strayCss: string[] = [];
for (const entry of readdirSync(join(dist, 'chunks')).filter((name) => name.endsWith('.css'))) {
  const path = join(dist, 'chunks', entry);
  if (fragments(path).every((fragment) => pageRules.has(fragment))) {
    rmSync(path);
  } else {
    strayCss.push(`chunks/${entry} has rules main.css lacks, and no page loads it`);
  }
}

function files(dir: string): { bytes: number; path: string }[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory()
      ? files(full)
      : [{ bytes: statSync(full).size, path: full.slice(dist.length + 1) }];
  });
}

const built = files(dist);
const total = built.reduce((sum, file) => sum + file.bytes, 0);
// oxlint-disable-next-line eslint/no-console -- the build script reports the bundle size to the terminal that ran it
console.log(`editor/dist: ${(total / BYTES_PER_MIB).toFixed(2)} MiB in ${built.length} files`);
const problems = [
  ...strayCss,
  ...built
    .filter((file) => file.bytes > MAX_FILE_BYTES)
    .map((file) => `${file.path} is over 10 MiB (${file.bytes} bytes)`),
  ...(built.length > MAX_FILES ? [`${built.length} files, more than ${MAX_FILES}`] : []),
  ...(redirected === 0
    ? [
        'Monaco no longer imports ./dompurify/dompurify.js, so the bundle holds its own DOMPurify, not the pinned one',
      ]
    : []),
];
if (problems.length > 0) {
  // oxlint-disable-next-line eslint/no-console -- the build script names the files over Orca's limits before it exits 1
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
