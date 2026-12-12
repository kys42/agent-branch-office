import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { projectHidden, projectOptions, toggleProject } from '../shared/project-visibility';
import type { Preferences, ProjectChoice, Snapshot } from '../shared/types';

/** Query the collector only while editing this setting. A hidden project is not in the desks. */
export function ProjectVisibility({
  active,
  demo,
  snapshot,
  onPrefs,
}: {
  active: boolean;
  demo?: boolean;
  snapshot: Snapshot;
  onPrefs: (p: Partial<Preferences>) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const text = t.settings.exclude;
  const prefs = snapshot.preferences;
  const [choices, setChoices] = useState<ProjectChoice[]>([]);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  // A hot transcript update is not a new project.
  const revision =
    active &&
    !demo &&
    JSON.stringify([
      snapshot.locale,
      prefs.privacy,
      prefs.enabledProviders,
      [...new Set(snapshot.sessions.map((s) => s.projectScopeId))].sort(),
    ]);
  useEffect(() => {
    if (!active || demo) return;
    let alive = true;
    setFailed(false);
    const unavailable = () => {
      if (!alive) return;
      setChoices([]);
      setFailed(true);
    };
    if (!api.projectChoices) return unavailable();
    void api.projectChoices().then((found) => {
      if (!alive) return;
      if (Array.isArray(found)) setChoices(found);
      else unavailable();
    }, unavailable);
    return () => {
      alive = false;
    };
  }, [active, demo, revision]);
  const options = projectOptions(
    demo
      ? snapshot.sessions.flatMap((s) =>
          s.projectScopeId ? [{ id: s.projectScopeId, project: s.project }] : [],
        )
      : choices,
    prefs,
  );
  const counts = new Map<string, number>();
  for (const { project } of options) counts.set(project, (counts.get(project) ?? 0) + 1);
  const save = async (patch: Partial<Preferences>) => {
    setSaving(true);
    try {
      await onPrefs(patch);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="settings-section scope-settings" data-guide-section="exclude" tabIndex={-1}>
      <h2>{text.title}</h2>
      <p>{text.body}</p>
      {prefs.excludedProjects.length > 0 && (
        <>
          <p>{text.legacy}</p>
          <div className="project-chips legacy-rules">
            {prefs.excludedProjects.map((project, i) => (
              <button
                key={project}
                disabled={saving}
                onClick={() =>
                  void save({
                    excludedProjects: prefs.excludedProjects.filter((name) => name !== project),
                  })
                }
              >
                {text.clearName(prefs.privacy ? t.settings.projectHidden + ' ' + (i + 1) : project)}
              </button>
            ))}
          </div>
        </>
      )}
      {!demo && failed && <p role="alert">{text.failed}</p>}
      <div className="project-chips">
        {options.map((choice) => {
          const { project, id, hint } = choice;
          const hidden = projectHidden({ project, projectScopeId: id }, prefs);
          const sameName = (counts.get(project) ?? 0) > 1;
          const shortId = id.slice(0, 8);
          const label = prefs.privacy
            ? t.settings.projectHidden + ' · ' + shortId
            : (sameName && hint ? hint + ' / ' : '') + project + (sameName ? ' · ' + shortId : '');
          return (
            <button
              key={id}
              className={hidden ? 'excluded' : ''}
              aria-pressed={hidden}
              aria-label={text.hide(label)}
              disabled={saving}
              onClick={() => void save({ projectVisibility: toggleProject(choice, prefs) })}
            >
              {hidden && <Check size={12} />}
              {label}
            </button>
          );
        })}
      </div>
      {!demo && (
        <>
          <h3>{text.collectionTitle}</h3>
          <p>{text.collectionBody}</p>
          <div className="project-chips">
            {options
              .filter((choice) => choice.local)
              .map(({ id, project, hint }) => {
                const paused =
                  prefs.collectionPausedProjects?.some((rule) => rule.id === id) ?? false;
                const sameName = (counts.get(project) ?? 0) > 1;
                const label = prefs.privacy
                  ? t.settings.projectHidden + ' · ' + id.slice(0, 8)
                  : (sameName && hint ? hint + ' / ' : '') +
                    project +
                    (sameName ? ' · ' + id.slice(0, 8) : '');
                return (
                  <button
                    key={id}
                    className={paused ? 'excluded' : ''}
                    aria-pressed={paused}
                    aria-label={text.pauseProject(label)}
                    disabled={saving}
                    onClick={() => void save({ projectCollectionChange: { id, pause: !paused } })}
                  >
                    {paused && <Check size={12} />}
                    {label}
                  </button>
                );
              })}
          </div>
        </>
      )}
    </section>
  );
}
