import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { gitEnv } from './git-baseline.ts';

const PROBE_TIMEOUT_MS = 3000;
const POSIX_DIRS_BEFORE_NIX = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', '/opt/local/bin'];
const POSIX_DIRS_AFTER_NIX = ['/run/current-system/sw/bin', '/nix/var/nix/profiles/default/bin'];
const NIX_PROFILE = '.nix-profile/bin';
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/u;
const WINDOWS_UNC_PATH = /^\\\\[^\\]+\\[^\\]+/u;

// On Windows only a drive path or a UNC path counts. Node resolves a root-relative `\tools` against the drive of the child's cwd.
// The probe and the real calls run in different folders, so they could find different executables.
const isAbsoluteDir = (dir: string, windows: boolean): boolean =>
  windows ? WINDOWS_DRIVE_PATH.test(dir) || WINDOWS_UNC_PATH.test(dir) : path.posix.isAbsolute(dir);

// Where Git is looked for. A relative PATH entry is dropped, because Git runs in the document's folder.
// That folder could otherwise supply the executable.
function gitCandidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string[] {
  const windows = platform === 'win32';
  const flavour = windows ? path.win32 : path.posix;
  const dirs = (env.PATH ?? '')
    .split(flavour.delimiter)
    .filter((dir) => dir !== '' && isAbsoluteDir(dir, windows));
  if (windows) {
    const folders: [string | undefined, string[]][] = [
      [env.ProgramFiles, ['Git', 'cmd']],
      [env['ProgramFiles(x86)'], ['Git', 'cmd']],
      [env.LOCALAPPDATA, ['Programs', 'Git', 'cmd']],
    ];
    for (const [base, rest] of folders) {
      if (base !== undefined && base !== '') dirs.push(flavour.join(base, ...rest));
    }
    dirs.push(flavour.join(home, 'scoop', 'shims'));
  } else {
    dirs.push(...POSIX_DIRS_BEFORE_NIX, flavour.join(home, NIX_PROFILE), ...POSIX_DIRS_AFTER_NIX);
  }
  const name = windows ? 'git.exe' : 'git';
  return [...new Set(dirs.map((dir) => flavour.join(dir, name)))];
}

async function runsAsGit(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    await new Promise<void>((resolve, reject) => {
      execFile(
        file,
        ['--version'],
        { cwd: tmpdir(), env: gitEnv(process.env), timeout: PROBE_TIMEOUT_MS, windowsHide: true },
        (error) => {
          if (error) reject(new Error(error.message));
          else resolve();
        }
      );
    });
    return true;
  } catch {
    return false;
  }
}

async function findGit(
  candidates: string[],
  probe: (file: string) => Promise<boolean> = runsAsGit
): Promise<string | null> {
  for (const file of candidates) {
    try {
      if (await probe(file)) return file;
    } catch {
      // A probe that throws is a candidate that is not Git: try the next one.
    }
  }
  return null;
}

export { findGit, gitCandidates, runsAsGit };
