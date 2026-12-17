import type { Preferences, Session } from './types';

/**
 * Claude profiles: extra Claude Code config folders (`CLAUDE_CONFIG_DIR`) the office also reads.
 * A person who runs Claude Code through their own launchers (a script that sets
 * `CLAUDE_CONFIG_DIR=~/.claude-<name>` and execs `claude`) keeps those conversations in a folder
 * of their own; each profile names one such folder, how it is shown (a short badge) and how a
 * conversation of it is started again (its launcher, else `CLAUDE_CONFIG_DIR=<folder> claude`).
 *
 * A profile is a variant of the Claude adapter: its sessions are Claude sessions with `profile`
 * set, collected, shown and launched by the same code. Nothing here reads a folder.
 */
export interface ClaudeProfile {
  /** Stable id kept on each of its sessions (`Session.profile`): `CLAUDE_PROFILE_ID`. */
  id: string;
  /** The badge shown beside its sessions (`H100`). */
  label: string;
  /** The config folder, absolute (what the launcher sets `CLAUDE_CONFIG_DIR` to). */
  root: string;
  /**
   * What starts a conversation of it: a launcher's name on PATH (`claude-h100`) or its absolute
   * path. Missing: `claude` with `CLAUDE_CONFIG_DIR` set to `root`.
   */
  command?: string;
  /** Missing: on. Off keeps the profile listed but reads nothing of it. */
  enabled?: boolean;
}

export const CLAUDE_PROFILE_MAX = 8;
export const CLAUDE_PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const CLAUDE_PROFILE_LABEL_MAX = 16;
/** A launcher: a bare executable name, or an absolute path to one. No shell words. */
export const CLAUDE_PROFILE_COMMAND =
  /^(?:\/[^\0\n\r\t'"`$\\;&|<>]{1,1023}|[A-Za-z0-9][\w.+-]{0,127})$/;
/** The prefix of the folders and launchers discovery offers (`~/.claude-<name>`, `claude-<name>`). */
export const CLAUDE_PROFILE_FOLDER_PREFIX = '.claude-';
export const CLAUDE_PROFILE_LAUNCHER_PREFIX = 'claude-';

const absolute = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);
const trimSlash = (p: string) => (p.length > 1 ? p.replace(/[\\/]+$/, '') : p);

/** Whether `inner` is `outer` or inside it (folder boundaries only). */
export function sameOrInside(inner: string, outer: string): boolean {
  const a = trimSlash(inner);
  const b = trimSlash(outer);
  return a === b || a.startsWith(b + '/') || a.startsWith(b + '\\');
}

/**
 * The profiles the office reads now: enabled, well-formed, each id and folder once, none the
 * default Claude folder itself or inside or around it (`defaultRoot`, when known), at most
 * `CLAUDE_PROFILE_MAX`. The first of two clashing profiles wins.
 */
export function activeClaudeProfiles(
  prefs: Pick<Preferences, 'claudeProfiles'> | null | undefined,
  defaultRoot?: string,
): ClaudeProfile[] {
  const out: ClaudeProfile[] = [];
  for (const p of prefs?.claudeProfiles ?? []) {
    if (out.length >= CLAUDE_PROFILE_MAX) break;
    if (!p || p.enabled === false || !CLAUDE_PROFILE_ID.test(p.id)) continue;
    if (typeof p.root !== 'string' || !absolute(p.root)) continue;
    const root = trimSlash(p.root);
    if (defaultRoot && (sameOrInside(root, defaultRoot) || sameOrInside(defaultRoot, root)))
      continue;
    if (out.some((o) => o.id === p.id || sameOrInside(root, o.root) || sameOrInside(o.root, root)))
      continue;
    out.push({ ...p, root });
  }
  return out;
}

/** The profile a session belongs to (undefined: the default Claude folder, or another agent). */
export function sessionProfile(
  prefs: Pick<Preferences, 'claudeProfiles'> | null | undefined,
  s: Pick<Session, 'provider' | 'profile'> | null | undefined,
): ClaudeProfile | undefined {
  if (!s?.profile || s.provider !== 'claude') return undefined;
  return prefs?.claudeProfiles?.find((p) => p.id === s.profile);
}

/**
 * The badge a session shows: its profile's label, or its id once the profile is gone from the
 * settings (the session still came from there). Null for the default folder.
 */
export function profileBadge(
  prefs: Pick<Preferences, 'claudeProfiles'> | null | undefined,
  s: Pick<Session, 'provider' | 'profile'> | null | undefined,
): string | null {
  if (!s?.profile || s.provider !== 'claude') return null;
  return sessionProfile(prefs, s)?.label || s.profile.toUpperCase();
}

/** Whether badges show (`Preferences.claudeProfileBadge`, missing: on). */
export const profileBadgesOn = (
  prefs: Pick<Preferences, 'claudeProfileBadge'> | null | undefined,
) => prefs?.claudeProfileBadge !== false;

/** The profile whose folder holds `file` (the longest folder wins). */
export function profileForPath<T extends Pick<ClaudeProfile, 'root'>>(
  profiles: readonly T[],
  file: string,
): T | undefined {
  let best: T | undefined;
  for (const p of profiles)
    if (sameOrInside(file, p.root) && (!best || p.root.length > best.root.length)) best = p;
  return best;
}

/** `.claude-h100` → `h100`: the name after the prefix, as an id (null when there is none). */
export function profileIdFor(folderName: string): string | null {
  const name = folderName.startsWith(CLAUDE_PROFILE_FOLDER_PREFIX)
    ? folderName.slice(CLAUDE_PROFILE_FOLDER_PREFIX.length)
    : folderName.replace(/^\./, '');
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 32);
  return CLAUDE_PROFILE_ID.test(id) ? id : null;
}

/** `.claude-h100` → `H100`: a short badge for a folder. */
export function profileLabelFor(folderName: string): string {
  const id = profileIdFor(folderName) ?? folderName;
  return id.toUpperCase().slice(0, CLAUDE_PROFILE_LABEL_MAX);
}

/** The launcher named after a folder (`.claude-h100` ↔ `claude-h100`), if one is listed. */
export function launcherFor(folderName: string, launchers: readonly string[]): string | undefined {
  if (!folderName.startsWith(CLAUDE_PROFILE_FOLDER_PREFIX)) return undefined;
  const wanted = folderName.slice(1);
  return launchers.find((name) => name === wanted);
}

/** An id not taken yet: `base`, else `base-2`, `base-3`… */
export function freeProfileId(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let i = 2; i < 100; i++) {
    const id = `${base.slice(0, 29)}-${i}`;
    if (!taken.includes(id)) return id;
  }
  return `${base.slice(0, 24)}-${Date.now().toString(36).slice(-6)}`;
}

/** What discovery offers (names only; the person chooses what to add). */
export interface ClaudeProfileCandidates {
  /** `~/.claude-*` folders that hold the folders a Claude config folder has (`projects/`). */
  folders: {
    root: string;
    name: string;
    id: string;
    label: string;
    /** A launcher of the same name (`claude-h100`), when one was found. */
    command?: string;
  }[];
  /** `claude-*` executables found in `~/.local/bin` or on PATH, by name. */
  launchers: { name: string; path: string }[];
}
