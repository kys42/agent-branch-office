import { createHash } from 'node:crypto';
import { localizeProject } from '../src/shared/canonical.js';
import { nativeProjectKey } from '../src/shared/office.js';
import type { Preferences, ProjectChoice, Session } from '../src/shared/types.js';

/**
 * Use the collector's actual repository identity before any custom area or visual regrouping.
 * Git worktrees with the same common directory belong together. A linked remote project is a
 * separate choice here, even when a person has dressed it as part of a local team.
 */
export const scopeId = (key: string, office = '') =>
  createHash('sha256')
    .update(JSON.stringify([office, key]))
    .digest('hex');
export const projectScopeId = (s: Session) => scopeId(nativeProjectKey(s), s.remote?.officeId);

/** Native scopes only; visual project grouping and remote visibility are unrelated. */
export const collectionPaused = (
  prefs: Pick<Preferences, 'collectionPausedProjects'>,
  id: string,
) => !!prefs.collectionPausedProjects?.some((rule) => rule.id === id);

/** Same input as nativeProjectKey for a stored local row. No transcript crosses this query. */
export const PROJECT_KEY_SQL = `COALESCE(
  CASE WHEN json_extract(data,'$.workspace.evidence') IS NOT 'unknown'
    THEN nullif(json_extract(data,'$.workspace.key'), '') END,
  nullif(json_extract(data,'$.cwd'), ''), 'unknown:' || id)`;

/** Only the project names in Settings get a disambiguator. Never send a whole path here. */
export function projectChoices(sessions: Session[], privacy: boolean): ProjectChoice[] {
  const found = new Map<string, ProjectChoice>();
  for (const s of sessions) {
    const id = projectScopeId(s);
    if (found.has(id)) continue;
    const parts = (s.workspace?.root || s.cwd || '').split(/[\\/]/).filter(Boolean);
    const hint = privacy ? undefined : s.remote?.label || parts.at(-2);
    found.set(id, {
      id,
      project: localizeProject(s.project),
      local: !s.remote && !nativeProjectKey(s).startsWith('unknown:'),
      ...(hint && { hint }),
    });
  }
  return [...found.values()];
}
