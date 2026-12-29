import { projectKey } from './office';
import { isCustomZone } from './zones';
import { waitingAmong, zoneVeilIds, type OfficeModel } from './office-model';

/** What the project panel (the big office's zone sign, #540) can do, in its order. */
export type ProjectPanelAction = 'focus' | 'veil' | 'show' | 'desks' | 'zones' | 'excludes';

export interface ProjectPanelFacts {
  key: string;
  /** Desks drawn in the zone (its sign's headcount). */
  count: number;
  /** Hiding the whole project: everyone shown here, those waiting for the person too. */
  veilIds: string[];
  /** Of those hiding takes, how many wait for the person (they are hidden as well). */
  waiting: number;
  /**
   * This project's colleagues hidden earlier: their own hidden sessions, to show again. Never
   * another project's: a helper filed here whose colleague sits hidden elsewhere stays out.
   */
  showIds: string[];
  /** How many of this project's desks showing again brings back. */
  hidden: number;
  /** A user-defined area (custom zone, #6): its rules live in Settings › 자리와 퇴근. */
  custom: boolean;
  remote: boolean;
}

const unique = <T>(xs: T[]) => [...new Set(xs)];

/**
 * One zone's project-level facts, from the shared office model: who hiding it hides (the zone
 * sign's hide) and who of its project is hidden already. Views draw these; nothing here decides
 * how.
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
  return {
    key,
    count: stationIds.length,
    veilIds,
    waiting: waitingAmong(model, veilIds),
    showIds: unique(back.flat()),
    hidden: back.length,
    custom: isCustomZone(key),
    remote,
  };
}

/**
 * The panel's items for these facts: zoom always; hide while anyone is shown; show again while
 * someone is hidden; desk looks, zone rules and excluded projects where the app can change them.
 * Excluding goes by project name across the whole app (other folders, other offices of that
 * name), more than one zone can say, so the panel only leads to Settings › 개인정보, 제외할
 * 프로젝트 — not while the screen is shared, nor from another office's zone.
 */
export function projectPanelActions(
  f: ProjectPanelFacts,
  can: { desks?: boolean; zones?: boolean; excludes?: boolean; privacy?: boolean },
): ProjectPanelAction[] {
  const out: ProjectPanelAction[] = ['focus'];
  if (f.veilIds.length) out.push('veil');
  if (f.showIds.length) out.push('show');
  if (can.desks) out.push('desks');
  if (can.zones && f.custom && !f.remote) out.push('zones');
  if (can.excludes && !can.privacy && !f.remote) out.push('excludes');
  return out;
}
