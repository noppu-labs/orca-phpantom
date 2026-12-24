import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { assert, test } from 'orca/testing';

import { downloadVerified } from '../../../../src/services/binary/download.ts';
import { extractSingleFile } from '../../../../src/services/binary/extract.ts';
import {
  atLeast,
  findExecutable,
  parseVersion,
  readVersion,
  wellKnownDirs,
} from '../../../../src/services/binary/find.ts';
import { BinaryProvider } from '../../../../src/services/binary/provider.ts';
import {
  assetFor,
  downloadUrl,
  type ReleaseAsset,
} from '../../../../src/services/binary/release.ts';
import {
  cacheDir,
  resolveBinary,
  type ResolveOptions,
} from '../../../../src/services/binary/resolve.ts';
import {
  oneTarGz,
  oneZip,
  paxEntry,
  tar,
  tarChecksum,
  tarGz,
  zip,
} from '../../../helpers/archives.ts';
import { gate } from '../../../helpers/gate.ts';
import { turn } from '../../../helpers/turn.ts';
import { openPhp, setup } from '../../../helpers/worker.ts';

async function withServer(body: Buffer, run: (url: string) => Promise<void>): Promise<void> {
  const server = createServer((_request, response) => {
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    await run(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/a`);
  } finally {
    server.close();
  }
}

function temp(): string {
  return mkdtempSync(join(tmpdir(), 'phpantom-binary-'));
}

function base(home: string): ResolveOptions {
  return {
    settingPath: '',
    allowDownload: false,
    env: { PATH: '' },
    platform: 'linux',
    arch: 'x64',
    home,
  };
}

test('maps all six platforms and nothing else', () => {
  assert.equal(assetFor('darwin', 'arm64')?.asset, 'phpantom_lsp-aarch64-apple-darwin.tar.gz');
  assert.equal(
    assetFor('win32', 'x64')?.sha256,
    '9b5b93400171881517a36dc34ac330db733399a6faaec7e88eec18d3189d11bd'
  );
  assert.equal(assetFor('linux', 'ia32'), null);
  assert.equal(assetFor('linux', 'toString'), null);
  assert.equal(
    downloadUrl(assetFor('linux', 'x64')!),
    'https://github.com/PHPantom-dev/phpantom_lsp/releases/download/1.1.0/phpantom_lsp-x86_64-unknown-linux-gnu.tar.gz'
  );
});
test('extracts the one file from each archive kind', () => {
  assert.equal(extractSingleFile(oneTarGz(), 'tar.gz', 'phpantom_lsp').toString(), 'fake-binary');
  assert.equal(extractSingleFile(oneZip(), 'zip', 'phpantom_lsp.exe').toString(), 'fake-exe');
  assert.throws(() => extractSingleFile(oneZip(), 'zip', 'other'), /archive has no other/u);
  assert.throws(() => extractSingleFile(oneTarGz(), 'tar.gz', 'other'), /archive has no other/u);
});
test('a pax header named like the member is skipped for the file entry', () => {
  const archive = tarGz([
    paxEntry('phpantom_lsp', 'path', 'phpantom_lsp'),
    { name: 'phpantom_lsp', data: 'real-bytes' },
  ]);
  assert.equal(extractSingleFile(archive, 'tar.gz', 'phpantom_lsp').toString(), 'real-bytes');
});
/** A gzipped tar of one `other` entry whose size field reads `field`. */
function tarWithSize(field: string): Buffer {
  const raw = tar({ other: 'x' });
  raw.fill(0, 124, 136);
  raw.write(field, 124, 'ascii');
  return gzipSync(raw);
}

for (const field of ['9', 'zz', '-1', '77777777777']) {
  test(`a tar size of ${field} is a corrupt header`, () => {
    assert.throws(
      () => extractSingleFile(tarWithSize(field), 'tar.gz', 'phpantom_lsp'),
      /corrupt tar header/u
    );
  });
}

// Runs in a child with a timeout, so a header that stops the walk from advancing fails the test instead of hanging it.
test('a negative tar size is a corrupt header, not an endless loop', () => {
  const extract = new URL('../../../../src/services/binary/extract.ts', import.meta.url).href;
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { extractSingleFile } = await import(process.argv[1]);
       try { extractSingleFile(Buffer.from(process.argv[2], 'base64'), 'tar.gz', 'phpantom_lsp'); console.log('returned'); }
       catch (error) { console.log(error.message); }`,
      extract,
      tarWithSize('-1000').toString('base64'),
    ],
    { encoding: 'utf8', timeout: 5000 }
  );
  assert.equal(child.signal, null, 'the extraction did not finish within 5 s');
  assert.equal(child.stdout.trim(), 'corrupt tar header', child.stderr);
});

/** `archive` with its local data cut to `keep` bytes, the central directory and end record kept and pointed at. */
function zipWithLocalCut(archive: Buffer, keep: number): Buffer {
  const directoryAt = archive.readUInt32LE(archive.length - 22 + 16);
  const cut = Buffer.concat([archive.subarray(0, keep), archive.subarray(directoryAt)]);
  cut.writeUInt32LE(keep, cut.length - 22 + 16);
  return cut;
}

for (const keep of [4, 46, 53]) {
  test(`a zip whose local data is cut to ${keep} bytes is a corrupt entry`, () => {
    assert.throws(
      () => extractSingleFile(zipWithLocalCut(oneZip(), keep), 'zip', 'phpantom_lsp.exe'),
      /corrupt zip entry/u
    );
  });
}

test('the generated tar refuses a name over 100 bytes', () => {
  assert.throws(() => tar({ ['n'.repeat(101)]: 'x' }), /over 100 bytes/u);
});
test('generated archives carry real gzip and zip framing', () => {
  const gz = oneTarGz();
  assert.equal(gz[0], 0x1f);
  assert.equal(gz[1], 0x8b);
  assert.equal(oneZip().readUInt32LE(0), 0x04_03_4b_50);
  assert.equal(oneZip().readUInt32LE(oneZip().length - 22), 0x06_05_4b_50);
});
test('generated tar has valid ustar headers and an end marker', () => {
  const archive = tar({ a: 'x', b: 'y'.repeat(600) });
  for (const offset of [0, 1024]) {
    const header = archive.subarray(offset, offset + 512);
    assert.equal(header.subarray(257, 262).toString(), 'ustar');
    assert.equal(Number.parseInt(header.subarray(148, 154).toString(), 8), tarChecksum(header));
  }
  assert.equal(archive.length, 512 + 512 + 512 + 1024 + 1024);
  assert.ok(archive.subarray(-1024).every((byte) => byte === 0));
});
test('round-trips content through every archive shape', () => {
  const body = Buffer.from(`${'z'.repeat(2000)}tail`);
  const files = { 'other.txt': 'skip me', 'phpantom_lsp': body };
  assert.equal(extractSingleFile(tarGz(files), 'tar.gz', 'phpantom_lsp').equals(body), true);
  assert.equal(
    extractSingleFile(tarGz({ './phpantom_lsp': body }), 'tar.gz', 'phpantom_lsp').equals(body),
    true
  );
  assert.equal(extractSingleFile(zip(files), 'zip', 'phpantom_lsp').equals(body), true);
  assert.equal(
    extractSingleFile(zip(files, { method: 'deflate' }), 'zip', 'phpantom_lsp').equals(body),
    true
  );
  assert.ok(zip(files, { method: 'deflate' }).length < zip(files).length);
});
test('reads and compares versions', () => {
  assert.equal(parseVersion('phpantom_lsp 1.1.0\n'), '1.1.0');
  assert.equal(parseVersion('something else'), null);
  assert.ok(atLeast('1.1.0', '1.1.0') && atLeast('1.10.0', '1.9.9') && !atLeast('1.0.9', '1.1.0'));
});
test('finds executables and well-known folders', () => {
  assert.equal(
    findExecutable('x', { PATH: '/a:/b' }, 'linux', (p) => p === '/b/x'),
    '/b/x'
  );
  assert.equal(
    findExecutable(
      'x',
      { PATH: String.raw`C:\a`, PATHEXT: '.EXE' },
      'win32',
      (p) => p === String.raw`C:\a\x.exe`
    ),
    String.raw`C:\a\x.exe`
  );
  assert.deepEqual(wellKnownDirs({ HOME: '/h' }, 'darwin'), [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/h/.cargo/bin',
  ]);
  assert.deepEqual(wellKnownDirs({ USERPROFILE: String.raw`C:\u` }, 'win32'), [
    String.raw`C:\u\.cargo\bin`,
  ]);
});
test('an empty or missing HOME or USERPROFILE adds no cargo folder', () => {
  assert.deepEqual(wellKnownDirs({}, 'win32'), []);
  assert.deepEqual(wellKnownDirs({ USERPROFILE: '' }, 'win32'), []);
  assert.deepEqual(wellKnownDirs({}, 'linux'), ['/opt/homebrew/bin', '/usr/local/bin']);
  assert.deepEqual(wellKnownDirs({ HOME: '' }, 'linux'), ['/opt/homebrew/bin', '/usr/local/bin']);
});
test('an empty XDG_CACHE_HOME places the cache as a missing one does', () => {
  assert.equal(cacheDir({ XDG_CACHE_HOME: '' }, 'linux', '/h'), '/h/.cache/noppu-labs.phpantom');
});
test('places the cache per platform', () => {
  assert.equal(cacheDir({}, 'darwin', '/h'), '/h/Library/Caches/noppu-labs.phpantom');
  assert.equal(cacheDir({}, 'linux', '/h'), '/h/.cache/noppu-labs.phpantom');
  assert.equal(cacheDir({ XDG_CACHE_HOME: '/x' }, 'linux', '/h'), '/x/noppu-labs.phpantom');
  assert.equal(
    cacheDir({ LOCALAPPDATA: String.raw`C:\L` }, 'win32', String.raw`C:\u`),
    String.raw`C:\L\noppu-labs.phpantom\cache`
  );
});
test('readVersion runs the binary and returns null for a missing one', async () => {
  const dir = temp();
  try {
    const script = join(dir, 'phpantom_lsp');
    writeFileSync(script, '#!/bin/sh\necho "phpantom_lsp 1.2.3"\n');
    chmodSync(script, 0o755);
    if (process.platform !== 'win32') {
      assert.equal(await readVersion(script), '1.2.3');
    }
    assert.equal(await readVersion(join(dir, 'missing')), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('rejects a download whose hash differs', async () => {
  await withServer(Buffer.from('tampered'), async (url) => {
    await assert.rejects(downloadVerified(url, '0'.repeat(64)), /checksum mismatch/u);
  });
});
test('accepts a download whose hash matches', async () => {
  const body = Buffer.from('payload');
  await withServer(body, async (url) => {
    const got = await downloadVerified(url, createHash('sha256').update(body).digest('hex'));
    assert.equal(got.toString(), 'payload');
  });
});
test('reports an HTTP error', async () => {
  const fetchImpl = (async () => new Response('no', { status: 404 })) as unknown as typeof fetch;
  await assert.rejects(
    downloadVerified('http://x/y', '0'.repeat(64), fetchImpl),
    /download failed: HTTP 404/u
  );
});
test('an explicit setting that does not work is an error, not a fallback', async () => {
  const home = temp();
  try {
    const r = await resolveBinary({ ...base(home), settingPath: '/nope/phpantom_lsp' });
    assert.deepEqual(r, {
      ok: false,
      message: 'phpantomPath is set to /nope/phpantom_lsp, which is not a working phpantom_lsp.',
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Only answers for files under the temp home, so a real Homebrew install on the host never leaks in.
const inHome =
  (home: string) =>
  async (path: string): Promise<string | null> =>
    path.startsWith(home) ? '1.1.0' : null;

const tarball = (): { asset: ReleaseAsset; body: Buffer } => {
  const body = oneTarGz();
  return {
    body,
    asset: {
      asset: 'one.tar.gz',
      sha256: createHash('sha256').update(body).digest('hex'),
      member: 'phpantom_lsp',
      kind: 'tar.gz',
    },
  };
};

test('skips an old PATH binary, downloads when allowed, then uses the cache', async () => {
  const home = temp();
  const bin = temp();
  try {
    const old = join(bin, 'phpantom_lsp');
    writeFileSync(old, 'old');
    chmodSync(old, 0o755);
    const { asset, body } = tarball();
    const readVersionImpl = async (path: string): Promise<string | null> =>
      path === old ? '1.0.0' : inHome(home)(path);
    let fetched = 0;
    let announced = 0;
    const fetchImpl = (async () => {
      fetched++;
      return new Response(new Uint8Array(body));
    }) as unknown as typeof fetch;
    const options: ResolveOptions = {
      ...base(home),
      env: { PATH: bin },
      allowDownload: true,
      readVersionImpl,
      assets: () => asset,
      fetchImpl,
      onDownload: () => {
        announced++;
      },
    };
    const first = await resolveBinary(options);
    assert.equal(first.ok && first.source, 'download');
    assert.equal(fetched, 1);
    assert.equal(announced, 1);
    if (first.ok) {
      assert.equal(readFileSync(first.path).toString(), 'fake-binary');
      assert.ok(existsSync(join(first.path, '..', 'verified')));
      assert.ok(!existsSync(`${first.path}.tmp`));
    }
    const second = await resolveBinary({
      ...options,
      fetchImpl: async () => {
        throw new Error('no network');
      },
    });
    assert.equal(second.ok && second.source, 'cache');
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});
test('shares one download between concurrent resolves', async () => {
  const home = temp();
  try {
    const { asset, body } = tarball();
    let fetched = 0;
    const options: ResolveOptions = {
      ...base(home),
      allowDownload: true,
      readVersionImpl: inHome(home),
      assets: () => asset,
      fetchImpl: async () => {
        fetched++;
        return new Response(new Uint8Array(body));
      },
    };
    const [a, b] = await Promise.all([resolveBinary(options), resolveBinary(options)]);
    assert.ok(a.ok && b.ok);
    assert.equal(fetched, 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
test('a cache entry without the verified marker is not trusted', async () => {
  const home = temp();
  try {
    const dir = join(cacheDir({}, 'linux', home), '1.1.0', 'linux-x64');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'phpantom_lsp'), 'unverified');
    const r = await resolveBinary({ ...base(home), readVersionImpl: inHome(home) });
    assert.equal(r.ok, false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
test('says how to install when downloads are off', async () => {
  const home = temp();
  try {
    const r = await resolveBinary({ ...base(home), readVersionImpl: async () => null });
    assert.deepEqual(r, {
      ok: false,
      message:
        'PHPantom 1.1.0 or newer was not found. Install it (brew install phpantom-lsp) or turn on "Download PHPantom when missing".',
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
test('an unsupported platform has no build', async () => {
  const home = temp();
  try {
    const r = await resolveBinary({
      ...base(home),
      arch: 'ia32',
      readVersionImpl: async () => null,
    });
    assert.deepEqual(r, { ok: false, message: 'PHPantom has no build for linux-ia32.' });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
test('a failed checksum leaves nothing in the cache', async () => {
  const home = temp();
  try {
    const { asset } = tarball();
    const r = await resolveBinary({
      ...base(home),
      allowDownload: true,
      readVersionImpl: inHome(home),
      assets: () => ({ ...asset, sha256: '0'.repeat(64) }),
      fetchImpl: async () => new Response('tampered'),
    });
    assert.equal(r.ok, false);
    assert.ok(!existsSync(join(cacheDir({}, 'linux', home), '1.1.0')));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Real download from GitHub. Opt in with PHPANTOM_INTEGRATION=1.
if (process.env.PHPANTOM_INTEGRATION === '1') {
  test('downloads, verifies and runs the real release', async () => {
    const home = temp();
    try {
      const r = await resolveBinary({
        settingPath: '',
        allowDownload: true,
        env: { PATH: '' },
        platform: process.platform,
        arch: process.arch,
        home,
        // The real PATH-less run must not pick up Homebrew's copy.
        readVersionImpl: (path) =>
          path.startsWith(home) ? readVersion(path) : Promise.resolve(null),
      });
      assert.ok(r.ok, r.ok ? '' : r.message);
      if (r.ok) {
        assert.equal(r.source, 'download');
        assert.equal(await readVersion(r.path), '1.1.0');
        // oxlint-disable-next-line eslint/no-console -- the opt-in integration test prints which release it downloaded and ran
        console.log(`integration: source=${r.source} version=${r.version} path=${r.path}`);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
}

// An empty version is no version: the condition rewrite keeps each of these a failure.
test('a setting whose binary reports an empty version is not a working binary', async () => {
  const home = temp();
  try {
    const setting = join(home, 'phpantom_lsp');
    writeFileSync(setting, 'x');
    const r = await resolveBinary({
      ...base(home),
      settingPath: setting,
      readVersionImpl: async () => '',
    });
    assert.deepEqual(r, {
      ok: false,
      message: `phpantomPath is set to ${setting}, which is not a working phpantom_lsp.`,
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
test('a PATH binary or a cached copy that reports an empty version is skipped', async () => {
  const home = temp();
  const bin = temp();
  try {
    writeFileSync(join(bin, 'phpantom_lsp'), 'installed');
    chmodSync(join(bin, 'phpantom_lsp'), 0o755);
    const dir = join(cacheDir({}, 'linux', home), '1.1.0', 'linux-x64');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'phpantom_lsp'), 'cached');
    writeFileSync(join(dir, 'verified'), '1.1.0');
    const asked: string[] = [];
    const r = await resolveBinary({
      ...base(home),
      env: { PATH: bin },
      readVersionImpl: async (path) => {
        asked.push(path);
        return path.startsWith(bin) || path.startsWith(home) ? '' : null;
      },
    });
    assert.equal(r.ok, false);
    assert.ok(asked.includes(join(bin, 'phpantom_lsp')));
    assert.ok(asked.includes(join(dir, 'phpantom_lsp')));
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});
test('a download whose binary reports an empty version did not run', async () => {
  const home = temp();
  try {
    const { asset, body } = tarball();
    const r = await resolveBinary({
      ...base(home),
      allowDownload: true,
      readVersionImpl: async () => '',
      assets: () => asset,
      fetchImpl: async () => new Response(new Uint8Array(body)),
    });
    assert.deepEqual(r, { ok: false, message: 'The downloaded phpantom_lsp did not run.' });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

const providerSettings = async () => ({ allowDownload: false, phpantomPath: '' });

test('a failure is kept for two minutes, then looked up again', async () => {
  let clock = 1_000_000;
  let lookups = 0;
  const logs: string[] = [];
  const provider = new BinaryProvider({
    resolve: async () => {
      lookups += 1;
      return { ok: false, message: 'the download failed' };
    },
    settings: providerSettings,
    log: (message) => {
      logs.push(message);
    },
    now: () => clock,
    onChange: () => undefined,
  });
  assert.deepEqual(await provider.get(), { ok: false, message: 'the download failed' });
  assert.equal(provider.snapshot().error, 'the download failed');
  await provider.get();
  assert.equal(lookups, 1);
  clock += 119_000;
  await provider.get();
  assert.equal(lookups, 1);
  clock += 2000;
  await provider.get();
  assert.equal(lookups, 2);
  assert.equal(logs.filter((line) => line.includes('PHPantom is not available')).length, 2);
});

test('forget during a lookup: its result is not kept', async () => {
  const lookup = gate();
  const hold = gate();
  const logs: string[] = [];
  const provider = new BinaryProvider({
    resolve: async () => {
      lookup.open();
      await hold.opened();
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
    settings: providerSettings,
    log: (message) => {
      logs.push(message);
    },
    now: () => 1_000_000,
    onChange: () => undefined,
  });
  const pending = provider.get();
  await lookup.opened();
  provider.forget();
  hold.open();
  assert.equal((await pending).ok, true);
  assert.equal(provider.snapshot().resolved, null);
  assert.ok(!logs.some((line) => line.includes('Using PHPantom')));
});

test('settings that cannot be read are a failed lookup', async () => {
  let lookups = 0;
  const provider = new BinaryProvider({
    resolve: async () => {
      lookups += 1;
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
    settings: async () => {
      throw new Error('no settings');
    },
    log: () => undefined,
    now: () => 1_000_000,
    onChange: () => undefined,
  });
  assert.deepEqual(await provider.get(), { ok: false, message: 'no settings' });
  assert.equal(provider.snapshot().error, 'no settings');
  assert.equal(lookups, 0);
});

test('downloading ends when the lookup throws', async () => {
  let changes = 0;
  const provider = new BinaryProvider({
    resolve: async (options) => {
      options.onDownload?.();
      throw new Error('boom');
    },
    settings: providerSettings,
    log: () => undefined,
    now: () => 1_000_000,
    onChange: () => {
      changes += 1;
    },
  });
  assert.deepEqual(await provider.get(), { ok: false, message: 'boom' });
  assert.equal(provider.snapshot().downloading, false);
  assert.ok(changes >= 2);
});

test('a failed binary lookup is kept for two minutes, and forgotten when the settings change', async () => {
  let clock = 1_000_000;
  let lookups = 0;
  const { worker, app } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    now: () => clock,
    resolve: async () => {
      lookups += 1;
      return { ok: false, message: 'the download failed' };
    },
  });
  const open = () => openPhp(worker, 'd1', '<?php // ok\n');
  assert.deepEqual(await open(), { state: 'error', message: 'the download failed' });
  // Tabs retry on showing and on typing: none of that downloads again.
  assert.deepEqual(await open(), { state: 'error', message: 'the download failed' });
  clock += 119_000;
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 1);
  clock += 2000;
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 2);
  app.binary.forget();
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 3);
  await app.commands.restart();
  assert.equal((await open()).state, 'error');
  assert.equal(lookups, 4);
});

test('a lookup begun before a settings change is not the one shown', async () => {
  const lookup = gate();
  const hold = gate();
  const { worker, app, logs } = await setup({
    files: { 'a/A.php': '<?php // ok\n' },
    resolve: async () => {
      lookup.open();
      await hold.opened();
      return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
    },
  });
  const opening = openPhp(worker, 'd1', '<?php // ok\n');
  await lookup.opened();
  app.binary.forget();
  hold.open();
  const status = await opening;
  assert.equal(status.state, 'ready');
  assert.ok(!logs.some((line) => line.includes('Using PHPantom')));
  assert.ok(!app.commands.status().includes('1.1.0'));
});

test('a lookup that works clears the last error, and forgetting an error reports the change', async () => {
  let clock = 1_000_000;
  let works = false;
  let changes = 0;
  const provider = new BinaryProvider({
    resolve: async () =>
      works
        ? { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' }
        : { ok: false, message: 'not yet' },
    settings: providerSettings,
    log: () => undefined,
    now: () => clock,
    onChange: () => {
      changes += 1;
    },
  });
  await provider.get();
  assert.equal(provider.snapshot().error, 'not yet');
  provider.forget();
  assert.equal(provider.snapshot().error, null);
  assert.equal(changes, 1);
  await provider.get();
  works = true;
  clock += 121_000;
  assert.equal((await provider.get()).ok, true);
  assert.equal(provider.snapshot().error, null);
  assert.equal(provider.snapshot().resolved?.version, '1.1.0');
  provider.forget();
  assert.equal(provider.snapshot().resolved, null);
});

test('a lookup dropped by a settings change leaves no error over the one that works', async () => {
  const hold = gate();
  let lookups = 0;
  const provider = new BinaryProvider({
    resolve: async () => {
      lookups += 1;
      if (lookups > 1) {
        return { ok: true, path: 'phpantom_lsp', version: '1.1.0', source: 'path' };
      }
      await hold.opened();
      return { ok: false, message: 'no binary' };
    },
    settings: providerSettings,
    log: () => undefined,
    now: () => 1_000_000,
    onChange: () => undefined,
  });
  const dropped = provider.get();
  await turn();
  provider.forget();
  assert.equal((await provider.get()).ok, true);
  hold.open();
  assert.deepEqual(await dropped, { ok: false, message: 'no binary' });
  assert.equal(provider.snapshot().error, null);
});
