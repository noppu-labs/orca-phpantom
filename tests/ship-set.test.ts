import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assert, test } from 'orca/testing';

import { CLIENT_INFO } from '../src/services/lsp/capabilities.ts';

const MiB = 1024 * 1024;
const root = fileURLToPath(new URL('..', import.meta.url));

interface Tracked {
  mode: string;
  path: string;
}

/** Tracked files as `git ls-files -s -z` reports them: what Orca installs from the tagged commit. */
function listTracked(): Tracked[] {
  const out = execFileSync('git', ['ls-files', '-s', '-z'], { cwd: root, encoding: 'utf8' });
  return out
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t');
      return { mode: entry.slice(0, entry.indexOf(' ')), path: entry.slice(tab + 1) };
    });
}

const tracked = listTracked();
const paths = tracked.map((file) => file.path);
const read = (path: string): string => readFileSync(root + path, 'utf8');
const sizeOf = (path: string): number => statSync(root + path).size;
interface ListingImage {
  alt: string;
  caption?: string;
  path: string;
}
interface Manifest {
  version: string;
  main?: string;
  icon?: string;
  cover?: ListingImage;
  screenshots?: ListingImage[];
  contributes?: {
    customEditors: { entry: string; extensions: string[]; id: string }[];
    syntaxes: { configuration?: string; path: string }[];
  };
}
const json = (path: string): Manifest => JSON.parse(read(path));

test('the plugin folder stays inside Orca install limits', () => {
  assert.ok(paths.length <= 2000, `${paths.length} tracked files, limit 2000`);
  const total = paths.reduce((sum, path) => sum + sizeOf(path), 0);
  assert.ok(total <= 50 * MiB, `${total} bytes tracked, limit ${50 * MiB}`);
});

// Our own budget, below Orca's limits: Orca's directory holds a plugin for review in its size category, and the threshold is unpublished.
// Raise a budget on purpose, in the change that needs the room, not to make a build pass.
// 0.3.2 raised the tree from 6 MiB: 5.53 MiB tracked before it, 6.08 MiB with the Blade grammar and its helpers, 6.77 MiB with the listing images.
// 0.3.3 raised images from 1 MiB: the 1600x1000 cover is 502 KiB and the icon 40 KiB, 1.05 MiB with the screenshots.
// 0.5.0 raised the tree from 7.25 MiB: 7.21 MiB tracked before it, 7.26 MiB with file watching, its tests and docs.
// 0.5.0 also raised the tree from 7.5 MiB and images from 1.25 MiB, for screenshots with code lenses and a sixth of a lens's references: 7.29 MiB and 1.05 MiB before, 7.92 MiB and 1.67 MiB after.
// 0.6.0 raised the tree from 8 MiB, for the README's Twig screenshot in docs/images/: 7.95 MiB tracked before it, 8.20 MiB after.
// 0.7.0 raised the tree from 8.25 MiB, for the Git gutter, its tests and docs: 8.20 MiB tracked before it, 8.25 MiB after.
// 0.8.1 raised the tree from 8.5 MiB, for the toolkit page and its social preview: 8.38 MiB tracked before it, 8.78 MiB after.
// The worker split raised the tree from 9 MiB, for its new services and tests: 8.97 MiB tracked before it, 9.05 MiB after.
const KiB = 1024;
const TRACKED_BUDGET_BYTES = 9.25 * MiB;
const EDITOR_DIST_BUDGET_BYTES = 5 * MiB;
const SYNTAXES_BUDGET_BYTES = 768 * KiB;
const IMAGES_BUDGET_BYTES = 1.75 * MiB;

test('the plugin stays inside its size budget', () => {
  const under = (prefix: string): number =>
    paths.filter((path) => path.startsWith(prefix)).reduce((sum, path) => sum + sizeOf(path), 0);
  const total = under('');
  assert.ok(
    total <= TRACKED_BUDGET_BYTES,
    `${total} bytes tracked, budget ${TRACKED_BUDGET_BYTES}`
  );
  const dist = under('editor/dist/');
  assert.ok(
    dist <= EDITOR_DIST_BUDGET_BYTES,
    `editor/dist is ${dist} bytes, budget ${EDITOR_DIST_BUDGET_BYTES}`
  );
  const syntaxes = under('syntaxes/');
  assert.ok(
    syntaxes <= SYNTAXES_BUDGET_BYTES,
    `syntaxes is ${syntaxes} bytes, budget ${SYNTAXES_BUDGET_BYTES}`
  );
  const images = under('images/');
  assert.ok(
    images <= IMAGES_BUDGET_BYTES,
    `images is ${images} bytes, budget ${IMAGES_BUDGET_BYTES}`
  );
});

// Why: Monaco bundles its own DOMPurify; the build swaps it for the npm package (scripts/build-editor.ts), and this keeps the three places that name its version together.
test('the bundle carries the DOMPurify that package-lock.json pins, and no other', () => {
  const lock = JSON.parse(read('package-lock.json')) as {
    packages: Record<string, { version: string }>;
  };
  const { version } = lock.packages['node_modules/dompurify'];
  const [major = 0, minor = 0] = version.split('.').map(Number);
  assert.ok(
    major > 3 || (major === 3 && minor >= 5),
    `dompurify ${version} is below 3.5.0, which fixes GHSA-hrxw-jjj6-2g2j`
  );
  const bundled = new Set(
    paths
      .filter((path) => path.startsWith('editor/dist/') && path.endsWith('.js'))
      .flatMap((path) =>
        [...read(path).matchAll(/DOMPurify (?<v>\d+\.\d+\.\d+)/gu)].map((match) => match.groups?.v)
      )
  );
  assert.deepEqual([...bundled], [version]);
  assert.ok(
    read('THIRD_PARTY_NOTICES.md').includes(`is DOMPurify ${version},`),
    `THIRD_PARTY_NOTICES.md does not name DOMPurify ${version}`
  );
});

const BANNED_EXTENSIONS = new Set(
  (
    '.zip .tar .gz .tgz .bz2 .xz .zst .7z .rar .jar .war .apk .deb .rpm .dmg .iso ' +
    '.node .so .dylib .dll .exe .bin .wasm .pyc .pyo .class .o .a .lib .ttf .otf ' +
    '.ttc .zst .lz .lzma .cpio .cab .jsc'
  ).split(' ')
);

const MAGIC: [string, number, number[]][] = [
  ['gzip', 0, [0x1f, 0x8b]],
  ['zip', 0, [0x50, 0x4b, 0x03, 0x04]],
  ['zip', 0, [0x50, 0x4b, 0x05, 0x06]],
  ['ELF', 0, [0x7f, 0x45, 0x4c, 0x46]],
  ['Mach-O', 0, [0xfe, 0xed, 0xfa, 0xce]],
  ['Mach-O', 0, [0xfe, 0xed, 0xfa, 0xcf]],
  ['Mach-O', 0, [0xce, 0xfa, 0xed, 0xfe]],
  ['Mach-O', 0, [0xcf, 0xfa, 0xed, 0xfe]],
  ['Mach-O', 0, [0xca, 0xfe, 0xba, 0xbe]],
  ['PE', 0, [0x4d, 0x5a]],
  ['wasm', 0, [0x00, 0x61, 0x73, 0x6d]],
  ['7z', 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]],
  ['rar', 0, [0x52, 0x61, 0x72, 0x21]],
  ['xz', 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]],
  ['bzip2', 0, [0x42, 0x5a, 0x68]],
  ['tar', 257, [0x75, 0x73, 0x74, 0x61, 0x72]],
  ['sfnt font', 0, [0x00, 0x01, 0x00, 0x00]],
  ['OpenType font', 0, [0x4f, 0x54, 0x54, 0x4f]],
  ['zstd', 0, [0x28, 0xb5, 0x2f, 0xfd]],
  ['ar/deb', 0, [0x21, 0x3c, 0x61, 0x72, 0x63, 0x68, 0x3e, 0x0a]],
  ['cab', 0, [0x4d, 0x53, 0x43, 0x46]],
  ['TrueType collection', 0, [0x74, 0x74, 0x63, 0x66]],
];

function head(path: string): Buffer {
  const buffer = Buffer.alloc(262);
  const fd = openSync(root + path, 'r');
  try {
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(fd);
  }
}

function refusal({ mode, path }: Tracked): string | undefined {
  if (mode === '120000') return 'symlink';
  if (mode === '100755') return 'executable bit';
  const dot = path.lastIndexOf('.');
  const extension = dot === -1 ? '' : path.slice(dot).toLowerCase();
  if (BANNED_EXTENSIONS.has(extension)) return `${extension} extension`;
  if (!existsSync(root + path)) return undefined;
  const bytes = head(path);
  const hit = MAGIC.find(([, offset, magic]) =>
    magic.every((byte, index) => bytes[offset + index] === byte)
  );
  return hit ? `${hit[0]} magic number` : undefined;
}

test('no tracked file is one the Orca plugin indexer refuses', () => {
  const refused = tracked.flatMap((file) => {
    const reason = refusal(file);
    return reason === undefined || reason === '' ? [] : [`${file.path}: ${reason}`];
  });
  assert.deepEqual(refused, [], `refused by the indexer:\n${refused.join('\n')}`);
});

test('every path the manifest names exists', () => {
  const manifest = json('orca-plugin.json');
  assert.equal(manifest.main, 'src/main.ts');
  const entries = (manifest.contributes?.customEditors ?? []).map((editor) => editor.entry);
  assert.ok(entries.length > 0, 'no custom editor entries');
  const syntaxes = (manifest.contributes?.syntaxes ?? []).flatMap((syntax) =>
    syntax.configuration === undefined ? [syntax.path] : [syntax.path, syntax.configuration]
  );
  assert.ok(syntaxes.length > 0, 'no syntaxes');
  const images = [manifest.cover, ...(manifest.screenshots ?? [])].flatMap((image) =>
    image === undefined ? [] : [image.path]
  );
  const icon = manifest.icon === undefined ? [] : [manifest.icon];
  for (const path of [manifest.main, ...entries, ...syntaxes, ...images, ...icon]) {
    assert.ok(existsSync(root + path), `${path} is missing`);
    assert.ok(paths.includes(path), `${path} is not tracked`);
  }
});

test('each custom editor has a page that sets its id as the language, and the pages differ in nothing else', () => {
  const editors = json('orca-plugin.json').contributes?.customEditors ?? [];
  assert.equal(editors.length, 3);
  assert.deepEqual(new Set(editors.map((editor) => editor.id)), new Set(['blade', 'php', 'twig']));
  const blank = (id: string, html: string): string =>
    html.replace(
      `window.__PHPANTOM_LANGUAGE__ = '${id}'`,
      'window.__PHPANTOM_LANGUAGE__ = LANGUAGE'
    );
  const pages = editors.map((editor) => {
    const html = read(editor.entry);
    assert.ok(
      html.includes(`window.__PHPANTOM_LANGUAGE__ = '${editor.id}'`),
      `${editor.entry} does not set ${editor.id}`
    );
    return blank(editor.id, html);
  });
  assert.equal(new Set(pages).size, 1, 'the pages differ beyond the language they set');
  assert.deepEqual(editors.find((editor) => editor.id === 'twig')?.extensions, ['.twig']);
});

test('editor entries and the files they load stay under 10 MiB, transpiled sources under 1 MiB', () => {
  const under = (prefixes: string[]) =>
    paths.filter((path) => prefixes.some((prefix) => path.startsWith(prefix)));
  for (const path of under(['editor/pages/', 'editor/dist/'])) {
    assert.ok(sizeOf(path) <= 10 * MiB, `${path} is over 10 MiB`);
  }
  for (const path of under(['src/', 'editor/src/']).filter((p) => /\.m?ts$/u.test(p))) {
    assert.ok(sizeOf(path) <= MiB, `${path} is over 1 MiB`);
  }
});

// What Orca's plugin directory accepts for a listing: PNG, JPEG or WEBP, and the sizes below. Only PNG is read here.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_SCREENSHOTS = 6;
const MAX_ALT = 160;
const MAX_CAPTION = 120;
const SCREENSHOT = { maxBytes: 1536 * 1024, minHeight: 800, minWidth: 1280 };
const COVER = { maxBytes: 1024 * 1024, minHeight: 500, minWidth: 800 };
const LISTING_IMAGES_MAX_BYTES = 8 * MiB;
const ICON = { maxBytes: 256 * 1024, minSide: 128 };

function assertListingImage(image: ListingImage, rule: typeof SCREENSHOT): void {
  const bytes = head(image.path);
  assert.deepEqual([...bytes.subarray(0, PNG_SIGNATURE.length)], PNG_SIGNATURE, image.path);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.ok(
    width >= rule.minWidth && height >= rule.minHeight,
    `${image.path} is ${width}x${height}, needs ${rule.minWidth}x${rule.minHeight}`
  );
  assert.ok(sizeOf(image.path) <= rule.maxBytes, `${image.path} is over ${rule.maxBytes} bytes`);
  assert.ok(image.alt.length > 0 && image.alt.length <= MAX_ALT, `${image.path} alt text`);
  assert.ok((image.caption?.length ?? 1) <= MAX_CAPTION, `${image.path} caption`);
}

test('the listing images fit what the plugin directory accepts', () => {
  const { cover, screenshots = [] } = json('orca-plugin.json');
  assert.ok(screenshots.length > 0 && screenshots.length <= MAX_SCREENSHOTS);
  for (const screenshot of screenshots) assertListingImage(screenshot, SCREENSHOT);
  if (cover !== undefined) assertListingImage(cover, COVER);
  const images = [...screenshots, ...(cover === undefined ? [] : [cover])];
  const total = images.reduce((sum, image) => sum + sizeOf(image.path), 0);
  assert.ok(total <= LISTING_IMAGES_MAX_BYTES, `${total} bytes of listing images`);
  assert.equal(new Set(images.map((image) => image.path)).size, images.length);
});

test('the icon is a square PNG the plugin directory accepts', () => {
  const { icon } = json('orca-plugin.json');
  assert.ok(icon !== undefined, 'the manifest names no icon');
  const bytes = head(icon);
  assert.deepEqual([...bytes.subarray(0, PNG_SIGNATURE.length)], PNG_SIGNATURE, icon);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.equal(width, height, `${icon} is ${width}x${height}, needs a square`);
  assert.ok(width >= ICON.minSide, `${icon} is ${width}px, needs ${ICON.minSide}px`);
  assert.ok(sizeOf(icon) <= ICON.maxBytes, `${icon} is over ${ICON.maxBytes} bytes`);
});

test('orca-plugin.json, package.json and the clientInfo sent to PHPantom carry the same version', () => {
  const { version } = json('orca-plugin.json');
  assert.equal(version, json('package.json').version);
  assert.equal(version, CLIENT_INFO.version);
  assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u);
});
