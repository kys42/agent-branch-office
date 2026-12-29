import { m } from './i18n/index.js';
import { summonChoices, summonProjects } from './dock-plus.js';
import type { ConversationChoice } from './launch-sheet.js';
import type { LaunchDestinationId } from './launch.js';
import type { OfficeZone, Session } from './types.js';

/**
 * The terminal manager's "+" (#496): a new session added from its sidebar. "새 에이전트 세션…"
 * opens the office's launch sheet there (the built-in terminal chosen first); "빈 터미널" opens a
 * plain login shell as a new built-in session in a folder. Main decides which folders a shell
 * may open in (`shellFolders`) and refuses what the rules refuse; the window only draws this.
 */

/**
 * Folders the header's "빈 터미널" lists: recent ones, then home. Only what is shown: a request
 * is checked against every folder main knows (`shellFolders` without a limit).
 */
export const TERM_ADD_FOLDERS = 8;

/** What main answers before the menu: why a plain shell cannot open now, or where it can. */
export interface TermAddOptions {
  /** Why no plain shell can open now (hidden, the built-in terminal off or unsupported). */
  refusal?: string;
  /** The folders the header's picker lists, the most recent first, home last. */
  folders: string[];
  /** The person's home folder (one of `folders`), shown as `~`. */
  home?: string;
}

/** Where a "+" was pressed: the sidebar's header, or a project group's heading. */
export type TermAddScope =
  | { at: 'header' }
  /** `key`: the group's project key; `cwds`: its rows' folders, the newest session's first. */
  | { at: 'group'; key: string; cwds: string[] };

/**
 * The folders a plain shell may open in: the built-in sessions' (newest first), then the
 * office's local conversations' (newest first), at most `limit` (none: all of them, what main
 * accepts) with the home folder always last. Only absolute paths; each once.
 */
export function shellFolders(input: {
  rows: readonly { cwd?: string | null; at?: number }[];
  sessions: readonly { cwd?: string | null; updatedAt?: number; remote?: unknown }[];
  home: string;
  limit?: number;
}): string[] {
  const limit = Math.max(1, input.limit ?? Infinity);
  const out: string[] = [];
  const add = (cwd: string | null | undefined) => {
    if (!cwd || !cwd.startsWith('/') || cwd === input.home || out.includes(cwd)) return;
    if (out.length < limit - 1) out.push(cwd);
  };
  for (const r of [...input.rows].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) add(r.cwd);
  for (const s of [...input.sessions]
    .filter((s) => !s.remote)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)))
    add(s.cwd);
  if (input.home.startsWith('/')) out.push(input.home);
  return out;
}

/** A shell request's folder, accepted only when it is one main knows. Throws otherwise. */
export function parseShellFolder(raw: unknown, allowed: readonly string[]): string {
  if (typeof raw !== 'string' || raw.length > 4096 || !allowed.includes(raw))
    throw new Error('bad shell folder');
  return raw;
}

/** The launch sheet's entry for a "+": its folders (the scope's first), conversations, default. */
export interface TermAgentEntry {
  from: 'project';
  projects: Session[];
  choices: ConversationChoice[];
  hidden: number;
  destination: LaunchDestinationId;
}

/**
 * The launch sheet a "+" opens, from the office's zones: a group's project (matched by its key,
 * else by one of its folders) with the group's own folder first; the header's every project,
 * the manager's groups (`order`) first. Null when the office has no folder for it (a launch
 * starts in a known conversation's folder, never one guessed).
 */
export function agentEntry(
  zones: Record<OfficeZone, Session[]> | null | undefined,
  scope: TermAddScope,
  order: readonly string[] = [],
): TermAgentEntry | null {
  if (!zones) return null;
  const projects = summonProjects(zones);
  const base = { from: 'project' as const, destination: 'builtin' as const };
  if (scope.at === 'group') {
    const project =
      projects.find((p) => p.key === scope.key) ??
      projects.find((p) => p.folders.some((f) => !!f.cwd && scope.cwds.includes(f.cwd)));
    if (!project) return null;
    const rank = (s: Session) => {
      const i = scope.cwds.indexOf(s.cwd ?? '');
      return i < 0 ? scope.cwds.length : i;
    };
    const folders = [...project.folders].sort((a, b) => rank(a) - rank(b));
    const choices = summonChoices(zones, project);
    return { ...base, projects: folders, choices: choices.list, hidden: choices.hidden };
  }
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i < 0 ? order.length : i;
  };
  const sorted = projects
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p.key) - rank(b.p.key) || a.i - b.i)
    .map(({ p }) => p);
  const seen = new Set<string>();
  const folders = sorted
    .flatMap((p) => p.folders)
    .filter((s) => !!s.cwd && !seen.has(s.cwd) && !!seen.add(s.cwd));
  if (!folders.length) return null;
  // Every offered project's conversations, as its own "+" has them (an away-only project's
  // lounge and archive too), each once.
  const ids = new Set<string>();
  const choices: ConversationChoice[] = [];
  let hidden = 0;
  for (const p of sorted) {
    const own = summonChoices(zones, p);
    hidden += own.hidden;
    for (const c of own.list)
      if (!ids.has(c.session.id)) {
        ids.add(c.session.id);
        choices.push(c);
      }
  }
  return { ...base, projects: folders, choices, hidden };
}

/** One item of the "+" menu: whether it can be chosen, and why not. */
export interface TermAddItem {
  available: boolean;
  reason: string;
}

/**
 * The menu's two items. Hidden screen content refuses both (no folder or name shows); an agent
 * session needs a destination on this platform and a folder of the office (`officeFailed`: the
 * office could not be read); a plain shell, main's answer (`refusal`). Each waits only for its
 * own answer (`loading`): main's for the shell, the office's for an agent session.
 */
export function addItems(input: {
  hidden: boolean;
  launchable: boolean;
  entry: TermAgentEntry | null;
  scope: TermAddScope;
  options: TermAddOptions | null;
  loading: { agent: boolean; shell: boolean };
  officeFailed?: boolean;
}): { agent: TermAddItem; shell: TermAddItem } {
  const a = m().shell.managerAdd;
  if (input.hidden) {
    const no = { available: false, reason: m().shell.manager.hidden };
    return { agent: no, shell: no };
  }
  const wait = { available: false, reason: a.loading };
  const agent: TermAddItem = !input.launchable
    ? { available: false, reason: a.agentUnavailable }
    : input.loading.agent && !input.entry
      ? wait
      : input.officeFailed
        ? { available: false, reason: a.officeFailed }
        : !input.entry
          ? { available: false, reason: input.scope.at === 'group' ? a.noProject : a.noProjects }
          : { available: true, reason: '' };
  const shell: TermAddItem = !input.options
    ? wait
    : input.options.refusal
      ? { available: false, reason: input.options.refusal }
      : input.scope.at === 'group' && !input.scope.cwds.length
        ? { available: false, reason: a.noFolder }
        : { available: true, reason: '' };
  return { agent, shell };
}

/** The folder a group's "빈 터미널" opens in: its first row's (main checks it is known). */
export const groupShellFolder = (cwds: readonly string[]) => cwds[0] ?? null;

/** A folder as the picker names it: `~` only for main's own home folder, else the full path. */
export function folderLabel(cwd: string, home: string | undefined): string {
  if (!home) return cwd;
  if (cwd === home) return '~';
  return cwd.startsWith(home.endsWith('/') ? home : home + '/')
    ? '~/' + cwd.slice(home.replace(/\/$/, '').length + 1)
    : cwd;
}

/** ⌘N in the manager: the header's "+" menu (no other key of the window or app uses it). */
export function addMenuKey(e: {
  type?: string;
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}): boolean {
  if ((e.type !== undefined && e.type !== 'keydown') || e.isComposing) return false;
  if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return e.code === 'KeyN' || e.key.toLowerCase() === 'n';
}
