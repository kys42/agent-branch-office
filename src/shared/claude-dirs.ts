import type { Preferences } from './types';

/**
 * Extra Claude Code config folders (`Preferences.claudeExtraDirs`): folders other than the
 * default one (`CLAUDE_CONFIG_DIR`, else `~/.claude`) whose sessions the office also reads, for
 * Claude Code run with another `CLAUDE_CONFIG_DIR`. Each is read like the default folder: its
 * `projects` transcripts and its `sessions` process records. Nothing here reads a folder.
 */
export const CLAUDE_EXTRA_DIRS_MAX = 8;

const absolute = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);

/** An absolute folder written one way (`/a//b/./c/../d/` → `/a/b/d`), as `path.join` writes. */
export function normalizeDir(dir: string): string {
  const drive = /^[A-Za-z]:/.exec(dir)?.[0] ?? '';
  const sep = drive ? '\\' : '/';
  const parts: string[] = [];
  for (const part of dir.slice(drive.length).split(/[\\/]+/)) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return drive + sep + parts.join(sep);
}

/** Whether `inner` is `outer` or inside it (folder boundaries only). */
export function sameOrInside(inner: string, outer: string): boolean {
  const a = normalizeDir(inner);
  const b = normalizeDir(outer);
  return a === b || a.startsWith(b.endsWith('/') ? b : b + '/') || a.startsWith(b + '\\');
}

/**
 * The extra folders read now: absolute, each once, none the default folder (`defaultRoot`, when
 * known) or inside or around it or another one, at most `CLAUDE_EXTRA_DIRS_MAX`.
 */
export function claudeExtraDirs(
  prefs: Pick<Preferences, 'claudeExtraDirs'> | null | undefined,
  defaultRoot?: string,
): string[] {
  const out: string[] = [];
  for (const raw of prefs?.claudeExtraDirs ?? []) {
    if (out.length >= CLAUDE_EXTRA_DIRS_MAX) break;
    if (typeof raw !== 'string' || !absolute(raw)) continue;
    const dir = normalizeDir(raw);
    const clash = (other: string) => sameOrInside(dir, other) || sameOrInside(other, dir);
    if ((defaultRoot && clash(defaultRoot)) || out.some(clash)) continue;
    out.push(dir);
  }
  return out;
}

/** The extra folder that holds `file` (undefined: none, e.g. the default folder's). */
export function claudeDirFor(
  dirs: readonly string[],
  file: string | undefined,
): string | undefined {
  if (!file || !absolute(file)) return undefined;
  return dirs.find((dir) => sameOrInside(file, dir));
}
