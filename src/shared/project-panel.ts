import type { Preferences } from './types';
import { projectKey } from './office';
import { isCustomZone } from './zones';
import { veilToggle, zoneVeilIds, type OfficeModel, type ResidentView } from './office-model';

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
  /** This project's colleagues hidden earlier, all their sessions: showing them again. */
  showIds: string[];
  /** How many of this project's desks are hidden now. */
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
  const hidden = [...model.veiled, ...model.veiledHelpers].filter(
    (v) => projectKey(v.session) === key,
  );
  const members = model.zones.office.filter((s) => projectKey(s) === key);
  const remote = members.some((s) => !!s.remote);
  return {
    key,
    count: stationIds.length,
    veilIds: zoneVeilIds(model, stationIds),
    waiting: shown.filter((v) => v.needsPerson).length,
    showIds: unique(hidden.flatMap((v) => veilToggle(model, v.session.id)?.ids ?? [])),
    hidden: hidden.length,
    projects: remote ? [] : unique(members.map((s) => s.project).filter(Boolean)).sort(),
    custom: isCustomZone(key),
    remote,
  };
}

/**
 * The panel's items for these facts: zoom always; hide while anyone is shown; show again while
 * someone is hidden; desk looks, zone rules and excluding where the app can change them.
 */
export function projectPanelActions(
  f: ProjectPanelFacts,
  can: { desks?: boolean; zones?: boolean; exclude?: boolean },
): ProjectPanelAction[] {
  const out: ProjectPanelAction[] = ['focus'];
  if (f.veilIds.length) out.push('veil');
  if (f.showIds.length) out.push('show');
  if (can.desks) out.push('desks');
  if (can.zones && f.custom && !f.remote) out.push('zones');
  if (can.exclude && !f.remote && f.projects.length) out.push('exclude');
  return out;
}

/** Preferences after excluding these project folders (Settings › 기록에서 제외할 프로젝트). */
export const excludeProjects = (
  prefs: Pick<Preferences, 'excludedProjects'>,
  projects: string[],
): Pick<Preferences, 'excludedProjects'> => ({
  excludedProjects: unique([...prefs.excludedProjects, ...projects]),
});
