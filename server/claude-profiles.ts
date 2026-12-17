import { access, constants, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CLAUDE_PROFILE_FOLDER_PREFIX,
  CLAUDE_PROFILE_LAUNCHER_PREFIX,
  launcherFor,
  profileIdFor,
  profileLabelFor,
  sameOrInside,
  type ClaudeProfileCandidates,
} from '../src/shared/claude-profiles.js';

/**
 * Claude profile discovery (src/shared/claude-profiles.ts): what the settings offer to add.
 * Names and folder kinds only: a folder counts when it holds the subfolders a Claude config
 * folder has, a launcher when an executable file of that name exists. No file is ever opened.
 *
 * Tests point both scans at a folder of their own: `AGENT_OFFICE_CLAUDE_PROFILE_SCAN_DIR` stands
 * for the home folder (its `.claude-*` folders, and its `.local/bin` as the only launcher
 * folder), `AGENT_OFFICE_CLAUDE_LAUNCHER_DIRS` names the launcher folders outright.
 */
export interface DiscoveryOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** The default Claude folder: never offered as a profile of itself. */
  defaultRoot?: string;
}

/** A subfolder every Claude Code config folder that has held a conversation has. */
const MARKERS = ['projects'];
const MAX_ENTRIES = 2000;

const isDir = async (p: string) => (await stat(p).catch(() => null))?.isDirectory() ?? false;

export function profileScanDirs(opts: DiscoveryOptions = {}) {
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const scan = env.AGENT_OFFICE_CLAUDE_PROFILE_SCAN_DIR;
  const base = scan && path.isAbsolute(scan) ? scan : home;
  const listed = env.AGENT_OFFICE_CLAUDE_LAUNCHER_DIRS;
  const launchers = listed
    ? listed.split(path.delimiter)
    : scan
      ? [path.join(base, '.local', 'bin')]
      : [
          path.join(home, '.local', 'bin'),
          '/opt/homebrew/bin',
          '/usr/local/bin',
          ...(env.PATH ?? '').split(path.delimiter),
        ];
  return {
    folders: base,
    launchers: [...new Set(launchers.filter((d) => d && path.isAbsolute(d)))],
  };
}

/** `claude-*` executables in the launcher folders, the first of each name. */
async function findLaunchers(dirs: string[]): Promise<ClaudeProfileCandidates['launchers']> {
  const found = new Map<string, string>();
  for (const dir of dirs) {
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names.slice(0, MAX_ENTRIES)) {
      if (!name.startsWith(CLAUDE_PROFILE_LAUNCHER_PREFIX) || found.has(name)) continue;
      if (!/^[A-Za-z0-9][\w.+-]{0,127}$/.test(name)) continue;
      const file = path.join(dir, name);
      try {
        if (!(await stat(file)).isFile()) continue;
        await access(file, constants.X_OK);
        found.set(name, file);
      } catch {
        /* not an executable file */
      }
    }
  }
  return [...found]
    .map(([name, file]) => ({ name, path: file }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function discoverClaudeProfiles(
  opts: DiscoveryOptions = {},
): Promise<ClaudeProfileCandidates> {
  const dirs = profileScanDirs(opts);
  const launchers = await findLaunchers(dirs.launchers);
  const names = launchers.map((l) => l.name);
  const folders: ClaudeProfileCandidates['folders'] = [];
  const entries = await readdir(dirs.folders).catch(() => [] as string[]);
  for (const name of entries.slice(0, MAX_ENTRIES).sort()) {
    if (!name.startsWith(CLAUDE_PROFILE_FOLDER_PREFIX)) continue;
    const root = path.join(dirs.folders, name);
    if (opts.defaultRoot && sameOrInside(root, opts.defaultRoot)) continue;
    const id = profileIdFor(name);
    if (!id || !(await isDir(root))) continue;
    if (!(await Promise.all(MARKERS.map((m) => isDir(path.join(root, m))))).every(Boolean))
      continue;
    const command = launcherFor(name, names);
    folders.push({ root, name, id, label: profileLabelFor(name), ...(command && { command }) });
  }
  return { folders, launchers };
}
