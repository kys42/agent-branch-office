import type { Preferences } from './types';
import { projectKey } from './office';
import { isCustomZone } from './zones';
import { zoneVeilIds, type OfficeModel, type ResidentView } from './office-model';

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
  const shown = stationIds
    .map((id) => model.view(id))
    .filter((v): v is ResidentView => !!v && !v.veiled);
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
  return {
    key,
    count: stationIds.length,
    veilIds: zoneVeilIds(model, stationIds),
    waiting: shown.filter((v) => v.needsPerson).length,
    showIds: unique(back.flat()),
    hidden: back.length,
    projects: remote ? [] : unique(members.map((s) => s.project).filter(Boolean)).sort(),
    custom: isCustomZone(key),
    remote,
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
  asked: readonly string[],
  f: Pick<ProjectPanelFacts, 'projects'>,
  actions: readonly ProjectPanelAction[],
): boolean {
  return (
    actions.includes('exclude') &&
    asked.length === f.projects.length &&
    asked.every((p, i) => p === f.projects[i])
  );
}
