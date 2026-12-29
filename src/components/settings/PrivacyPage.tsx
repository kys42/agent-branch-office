import { Check, ShieldCheck } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { useSettings } from './context';
import { Group, Row, SwitchRow } from './rows';

export function PrivacyPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const { snapshot, prefs: p, onPrefs } = useSettings();
  const projects = [
    ...new Set([...snapshot.sessions.map((x) => x.project), ...p.excludedProjects]),
  ].sort();
  return (
    <>
      <Group title={g.screen} anchor="privacy">
        <SwitchRow
          id="privacy"
          checked={p.privacy}
          onChange={() => onPrefs({ privacy: !p.privacy })}
        />
        <SwitchRow id="pause" checked={p.paused} onChange={() => onPrefs({ paused: !p.paused })} />
      </Group>
      <Group title={g.exclude} className="scope-settings">
        <Row
          id="exclude"
          below={
            <div className="project-chips">
              {projects.map((project) => {
                const excluded = p.excludedProjects.includes(project);
                return (
                  <button
                    type="button"
                    key={project}
                    aria-pressed={excluded}
                    className={excluded ? 'excluded' : ''}
                    onClick={() =>
                      onPrefs({
                        excludedProjects: excluded
                          ? p.excludedProjects.filter((x) => x !== project)
                          : [...p.excludedProjects, project],
                      })
                    }
                  >
                    {excluded && <Check size={12} />}{' '}
                    {p.privacy ? t.settings.projectHidden : project}
                  </button>
                );
              })}
            </div>
          }
        />
      </Group>
      <Group className="local-promise">
        <Row id="local-data">
          <ShieldCheck size={22} aria-hidden="true" />
        </Row>
      </Group>
    </>
  );
}
