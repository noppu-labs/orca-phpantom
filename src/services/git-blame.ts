import { basename, dirname } from 'node:path';

import { NOT_COMMITTED } from '../constants/blame.ts';
import { CARRIAGE_RETURN, LINE_FEED } from '../constants/characters.ts';
import { BYTES_PER_KIB } from '../constants/units.ts';
import type { GitBlame } from '../protocol.ts';
import { gitEnv, runGit } from './git-run.ts';

const BLAME_TIMEOUT_MS = 10_000;
const BLAME_MAX_MIB = 16;
const BLAME_MAX_BYTES = BLAME_MAX_MIB * BYTES_PER_KIB * BYTES_PER_KIB;
const BLAME_MAX_LINES = 20_000;

const ALL_ZEROS = /^0+$/u;
// `<hash> <original line> <final line> [<group size>]`; the hash is 40 hex digits, or 64 with SHA-256.
const ENTRY_HEADER = /^(?<hash>[0-9a-f]{40}|[0-9a-f]{64}) \d+ (?<line>\d+)(?: \d+)?$/u;
const AUTHOR_PREFIX = 'author ';
const AUTHOR_TIME_PREFIX = 'author-time ';
const IGNORE_REVS_KEY = 'blame.ignorerevsfile';
const CONFIG_KEYS = String.raw`^(filter\..*|blame\.ignorerevsfile)$`;
const DRIVER_KEY = /^filter\.(?<driver>.*)\.(?:clean|smudge|process|required)$/iu;

type ParsedBlame = Pick<GitBlame, 'authors' | 'lines' | 'times'>;

// Porcelain prints a commit's `author` and `author-time` only before its first line.
// Each entry ends with its tab-prefixed content line, so a content line that looks like a header is never read as one.
function parseBlame(porcelain: string, lineCount: number): ParsedBlame {
  const authors: string[] = [];
  const lines: number[] = Array.from({ length: lineCount }, () => NOT_COMMITTED);
  const times: number[] = Array.from({ length: lineCount }, () => 0);
  const commits = new Map<string, { author: string; time: number }>();
  let entry: { hash: string; line: number } | null = null;
  for (const text of porcelain.split('\n')) {
    if (entry === null) {
      const { hash, line } = ENTRY_HEADER.exec(text)?.groups ?? {};
      if (hash !== undefined && line !== undefined) {
        entry = { hash, line: Number(line) - 1 };
        if (!commits.has(hash)) commits.set(hash, { author: '', time: 0 });
      }
    } else if (text.startsWith('\t')) {
      const commit = commits.get(entry.hash);
      const { line } = entry;
      if (commit && !ALL_ZEROS.test(entry.hash) && line >= 0 && line < lineCount) {
        let index = authors.indexOf(commit.author);
        if (index === -1) index = authors.push(commit.author) - 1;
        lines[line] = index;
        times[line] = commit.time;
      }
      entry = null;
    } else {
      const commit = commits.get(entry.hash);
      if (commit && text.startsWith(AUTHOR_TIME_PREFIX)) {
        commit.time = Number(text.slice(AUTHOR_TIME_PREFIX.length)) || 0;
      } else if (commit && text.startsWith(AUTHOR_PREFIX)) {
        commit.author = text.slice(AUTHOR_PREFIX.length);
      }
    }
  }
  return { authors, lines, times };
}

// A driver name may be empty or contain dots, so it is everything between `filter.` and the last dot.
function filterDrivers(keys: string[]): string[] {
  const drivers = new Set<string>();
  for (const key of keys) {
    const driver = DRIVER_KEY.exec(key)?.groups?.driver;
    if (driver !== undefined) drivers.add(driver);
  }
  return [...drivers];
}

// Lines as Monaco counts them (`\r\n`, `\r` and `\n` each end one), without a last empty one.
// Counting stops once past `max`, so a huge text is not read to its end.
function countLines(text: string, max: number): number {
  let lines = 0;
  let open = false;
  for (let index = 0; index < text.length; index++) {
    const code = text.codePointAt(index);
    if (code !== LINE_FEED && code !== CARRIAGE_RETURN) {
      open = true;
      continue;
    }
    if (code === CARRIAGE_RETURN && text.codePointAt(index + 1) === LINE_FEED) index++;
    lines++;
    open = false;
    if (lines > max) return lines;
  }
  return open ? lines + 1 : lines;
}

// Blames the document's live text against HEAD, so an unsaved or uncommitted line comes back as not committed.
// Git runs in the document's folder, so `git` must be an absolute path. A bare name could let that folder supply the executable.
// Null means the file has no blame.
// A Git command it could not finish (a timeout, the output cap, a signal) rejects, so the frame keeps its rows.
async function gitBlame(
  git: string,
  path: string,
  text: string,
  revision: number,
  previous: string | null,
  env: NodeJS.ProcessEnv = gitEnv(process.env)
): Promise<GitBlame | { id: string } | null> {
  const lineCount = countLines(text, BLAME_MAX_LINES);
  if (lineCount > BLAME_MAX_LINES) return null;
  // Orca can hand over a decomposed (NFD) name on macOS, while Git stores the composed one.
  const base = basename(path);
  const name = process.platform === 'darwin' ? base.normalize('NFC') : base;
  const cwd = dirname(path);
  const head = await runGit(git, cwd, env, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  // Status 1 is an unborn HEAD, which has nothing to blame against.
  if (head.status !== 0) return null;
  const id = `${head.stdout.trim()}:${revision}`;
  if (previous === id) return { id };
  const config = await runGit(git, cwd, env, [
    'config',
    '--name-only',
    '--get-regexp',
    CONFIG_KEYS,
  ]);
  // Status 1 is no match. Any other status leaves the filter drivers unknown, so nothing runs.
  if (config.status !== 0 && config.status !== 1) return null;
  const keys = config.stdout.split('\n').filter((key) => key !== '');
  const drivers = filterDrivers(keys);
  // A `-c` override splits at the first `=`, so it cannot name a driver whose name holds one.
  if (drivers.some((driver) => driver.includes('='))) return null;
  // Blame converts the text it reads from stdin as a worktree file, which runs a repository's clean and process filters.
  // Blanking `clean` and `process` stops a driver from running; `required=false` stops a blank one from failing the blame.
  const quiet = drivers.flatMap((driver) => [
    '-c',
    `filter.${driver}.clean=`,
    '-c',
    `filter.${driver}.process=`,
    '-c',
    `filter.${driver}.required=false`,
  ]);
  const args = [...quiet, 'blame', '--porcelain', '--no-textconv', '--contents', '-', '--', name];
  const options = { input: text, maxBytes: BLAME_MAX_BYTES, timeoutMs: BLAME_TIMEOUT_MS };
  let blamed = await runGit(git, cwd, env, args, options);
  if (blamed.status !== 0 && keys.some((key) => key.toLowerCase() === IGNORE_REVS_KEY)) {
    // A blame.ignoreRevsFile that this repository lacks makes Git exit non-zero.
    // Blanking the key does not clear it, but the option does, so retry once without any ignore list.
    const plain = [...quiet, 'blame', '--no-ignore-revs-file', ...args.slice(quiet.length + 1)];
    blamed = await runGit(git, cwd, env, plain, options);
  }
  if (blamed.status !== 0) return null;
  const { authors, lines, times } = parseBlame(blamed.stdout, lineCount);
  return { authors, id, lines, times, version: revision };
}

export { BLAME_MAX_BYTES, BLAME_MAX_LINES, BLAME_TIMEOUT_MS, countLines, gitBlame, parseBlame };
