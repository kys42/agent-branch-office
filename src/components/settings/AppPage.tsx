import { useI18n } from '../../lib/i18n';
import { api } from '../../lib/api';
import { LOCALES, type LocalePreference } from '../../shared/i18n';
import { AppHealth } from '../AppHealth';
import { usePageActive, useSettings } from './context';
import { Group, Row, SelectRow, SwitchRow } from './rows';

export function AppPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const u = t.settings.updates;
  const { prefs: p, env, onPrefs, notify, release } = useSettings();
  const active = usePageActive();
  const { answer, check, savingChannel, saveChannel } = release;
  const said =
    answer &&
    {
      checking: u.checking,
      current: u.upToDate,
      available: answer.state === 'available' ? u.available(answer.version) : '',
      failed: u.failed,
      unavailable: u.unavailable,
      inconclusive: u.inconclusive,
    }[answer.state];
  return (
    <>
      <Group title={g.language}>
        <SelectRow<LocalePreference>
          id="language"
          value={p.locale ?? 'auto'}
          options={[
            { value: 'auto', label: t.common.language.auto },
            ...(Object.keys(LOCALES) as (keyof typeof LOCALES)[]).map((locale) => ({
              value: locale,
              label: LOCALES[locale].label,
            })),
          ]}
          onChange={(locale) => onPrefs({ locale })}
        />
      </Group>
      {/* The installed app's launch-time release check (#369). Off: no request. */}
      {env.app && (
        <Group title={g.updates} anchor="updates">
          <Row
            id="update-check"
            hint={<span role="status">{said || t.settingsMenu.items['update-check'].hint}</span>}
          >
            {answer?.state === 'available' && (
              <button
                type="button"
                className="setting-action"
                onClick={() => void api.openLink?.(answer.url)}
              >
                {t.app.releaseNotice.view}
              </button>
            )}
            <button
              type="button"
              className="setting-action"
              disabled={answer?.state === 'checking' || savingChannel}
              onClick={() => void check()}
            >
              {u.checkButton}
            </button>
          </Row>
          <SwitchRow
            id="update-startup"
            checked={p.startupUpdateCheck !== false}
            onChange={() => onPrefs({ startupUpdateCheck: p.startupUpdateCheck === false })}
          />
          <SwitchRow
            id="update-preview"
            checked={p.updatePreviewChannel === true}
            onChange={() =>
              saveChannel(onPrefs({ updatePreviewChannel: p.updatePreviewChannel !== true }))
            }
          />
        </Group>
      )}
      {env.appHealth && (
        <Group title={g.about}>
          <Row id="app-health" below={<AppHealth active={active} notify={notify} />} />
        </Group>
      )}
    </>
  );
}
