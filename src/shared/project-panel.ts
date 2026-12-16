import type { Preferences, Session } from './types';
import { nativeProjectKey, projectKey } from './office';
import { canonicalProject } from './canonical';
import { isCustomZone } from './zones';
import { waitingAmong, zoneVeilIds, type OfficeModel } from './office-model';

/** What the project panel (the big office's zone sign, #540) can do, in its order. */
export type ProjectPanelAction = 'focus' | 'veil' | 'show' | 'desks' | 'zones' | 'exclude';

export interface ProjectPanelFacts {
  key: string;
  /** Desks drawn in the zone (its sign's headcount). */
  count: number;
  /** Hiding the whole project: everyone shown here, those waiting for the person too. */
  veilIds: string[];
  /** Of the desks shown here, how many wait for the person (they are hidden as well). */
  waiting: number;
  /**
   * This project's colleagues hidden earlier: their own hidden sessions, to show again. Never
   * another project's: a helper filed here whose colleague sits hidden elsewhere stays out.
   */
  showIds: string[];
  /** How many of this project's desks showing again brings back. */
  hidden: number;
  /** The local project folders behind the zone, for excluding (none: a remote zone). */
  projects: string[];
  /** A user-defined area (custom zone, #6): its rules live in Settings › 구역. */
  custom: boolean;
  remote: boolean;
  /** Every folder excluding these names takes (exclusion goes by name), as shown to the person. */
  reach: ExcludeReach;
}

/**
 * Excluding goes by project name (Settings › 기록에서 제외할 프로젝트), so every folder of that
 * name goes: /work/client-a/api and /work/client-b/api both leave for "api".
 */
export interface ExcludeReach {
  /** Each folder by that name, short ("client-a/api"); longer where two would read the same. */
  folders: string[];
  /** Of those, the ones sitting in another zone of the office right now: they leave too. */
  others: string[];
}

const segments = (folder: string) => folder.split(/[\\/]+/).filter(Boolean);
/** "client-a/api" for /work/client-a/api: enough to tell same-named folders apart. */
function folderLabels(folders: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of folders) {
    const parts = segments(f);
    let n = Math.min(2, parts.length);
    const label = (k: number) => parts.slice(-k).join('/') || f;
    // Two folders reading the same: show more of the path until they differ.
    while (
      n < parts.length &&
      folders.some((o) => o !== f && segments(o).slice(-n).join('/') === label(n))
    )
      n++;
    out.set(f, f.startsWith('unknown:') ? f : label(n));
  }
  return out;
}

/**
 * Which folders excluding these project names takes, from every local colleague the office
 * knows (any zone, hidden or not), and which of them sit in another zone than `key`.
 */
export function excludeReach(sessions: Session[], projects: string[], key: string): ExcludeReach {
  const names = new Set(projects.map(canonicalProject));
  const taken = sessions.filter((s) => !s.remote && names.has(canonicalProject(s.project)));
  const folders = unique(taken.map(nativeProjectKey)).sort();
  const labels = folderLabels(folders);
  const elsewhere = new Set(
    taken.filter((s) => projectKey(s) !== key && s.zone !== 'archive').map(nativeProjectKey),
  );
  return {
    folders: folders.map((f) => labels.get(f)!),
    others: folders.filter((f) => elsewhere.has(f)).map((f) => labels.get(f)!),
  };
}

const unique = <T>(xs: T[]) => [...new Set(xs)];

/**
 * One zone's project-level facts, from the shared office model: who hiding it hides (the zone
 * sign's hide), who of its project is hidden already, and which folders excluding it covers.
 * Views draw these; nothing here decides how.
 */
export function projectPanelFacts(
  model: OfficeModel,
  key: string,
  stationIds: string[],
): ProjectPanelFacts {
  const members = model.zones.office.filter((s) => projectKey(s) === key);
  const remote = members.some((s) => !!s.remote);
  const stamped = new Set(model.hiddenSessionIds);
  const back = members.flatMap((s) => {
    const v = model.view(s.id);
    if (!v?.veiled || v.session.id !== s.id) return [];
    // Hidden with a colleague in another project: only that project can bring it back.
    const host = s.attachedTo ? model.view(s.attachedTo) : undefined;
    if (host?.veiled && projectKey(host.session) !== key) return [];
    const ids = (s.resident?.sessionIds ?? [s.id]).filter((id) => stamped.has(id));
    return ids.length ? [ids] : [];
  });
  const veilIds = zoneVeilIds(model, stationIds);
  const projects = remote ? [] : unique(members.map((s) => s.project).filter(Boolean)).sort();
  return {
    key,
    count: stationIds.length,
    veilIds,
    waiting: waitingAmong(model, veilIds),
    showIds: unique(back.flat()),
    hidden: back.length,
    projects,
    custom: isCustomZone(key),
    remote,
    reach: excludeReach(Object.values(model.zones).flat(), projects, key),
  };
}

/**
 * The panel's items for these facts: zoom always; hide while anyone is shown; show again while
 * someone is hidden; desk looks, zone rules and excluding where the app can change them.
 * Excluding takes whole project folders, so it is only offered for a project's own zone: a
 * user-defined area (it may hold part of a repository) points to its zone rules instead, and
 * while the screen is shared the folders it would take cannot be named, so it waits.
 */
export function projectPanelActions(
  f: ProjectPanelFacts,
  can: { desks?: boolean; zones?: boolean; exclude?: boolean; privacy?: boolean },
): ProjectPanelAction[] {
  const out: ProjectPanelAction[] = ['focus'];
  if (f.veilIds.length) out.push('veil');
  if (f.showIds.length) out.push('show');
  if (can.desks) out.push('desks');
  if (can.zones && f.custom && !f.remote) out.push('zones');
  if (can.exclude && !can.privacy && !f.custom && !f.remote && f.projects.length)
    out.push('exclude');
  return out;
}

/** Preferences after excluding these project folders (Settings › 기록에서 제외할 프로젝트). */
export const excludeProjects = (
  prefs: Pick<Preferences, 'excludedProjects'>,
  projects: string[],
): Pick<Preferences, 'excludedProjects'> => ({
  excludedProjects: unique([...prefs.excludedProjects, ...projects]),
});

/**
 * Whether an open "exclude these folders?" question still stands: the zone holds the same
 * folders and excluding is still offered (not a custom zone, the screen not shared). Otherwise
 * it closes rather than be answered for something the person was not asked about.
 */
export function excludeStillAsked(
  asked: Pick<ProjectPanelFacts, 'projects' | 'reach'>,
  f: Pick<ProjectPanelFacts, 'projects' | 'reach'>,
  actions: readonly ProjectPanelAction[],
): boolean {
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((x, i) => x === b[i]);
  return (
    actions.includes('exclude') &&
    same(asked.projects, f.projects) &&
    same(asked.reach.folders, f.reach.folders) &&
    same(asked.reach.others, f.reach.others)
  );
}
