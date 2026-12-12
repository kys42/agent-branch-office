import { canonicalProject } from './canonical';
import type { Preferences, ProjectChoice, ProjectVisibilityRule } from './types';

type Settings = Pick<
  Preferences,
  'excludedProjects' | 'projectVisibility' | 'collectionPausedProjects'
>;
export type ProjectRef = { project: string; projectScopeId?: string };

/** Never infer that an old name rule refers to just one of several projects. */
export const hiddenByName = (project: string, prefs: Settings) =>
  prefs.excludedProjects.some((x) => canonicalProject(x) === canonicalProject(project));

export function projectHidden({ project, projectScopeId }: ProjectRef, prefs: Settings) {
  const rule = prefs.projectVisibility?.find((r) => r.id === projectScopeId);
  if (rule?.hidden) return true;
  if (rule && canonicalProject(rule.project) === canonicalProject(project)) return false;
  // A saved copy from an older build can outlive its source without an identity. Never
  // expose such a copy as an exception on a guess; a visible namesake with its own id is safe.
  if (
    !projectScopeId &&
    prefs.projectVisibility?.some(
      (r) => r.hidden && canonicalProject(r.project) === canonicalProject(project),
    )
  )
    return true;
  return hiddenByName(project, prefs);
}

/** A local exception can reveal this exact workspace, never all other past/future namesakes. */
export function toggleProject(choice: ProjectChoice, prefs: Settings): ProjectVisibilityRule[] {
  const { id, project } = choice;
  const kept = (prefs.projectVisibility ?? []).filter((r) => r.id !== id);
  const hidden = !projectHidden({ project, projectScopeId: id }, prefs);
  return hidden === hiddenByName(project, prefs) ? kept : [...kept, { id, project, hidden }];
}

/** Also allow undo after the last session of the hidden project leaves the collection. */
export function projectOptions(choices: ProjectChoice[], prefs: Settings): ProjectChoice[] {
  const items = new Map<string, ProjectChoice>();
  for (const { id, project } of prefs.projectVisibility ?? []) items.set(id, { id, project });
  for (const { id, project } of prefs.collectionPausedProjects ?? [])
    items.set(id, { id, project, local: true });
  for (const choice of choices) items.set(choice.id, choice);
  return [...items.values()].sort(
    (a, b) => a.project.localeCompare(b.project) || a.id.localeCompare(b.id),
  );
}
