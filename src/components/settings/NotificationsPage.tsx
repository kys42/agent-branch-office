import { useI18n } from '../../lib/i18n';
import { cardReadSettings } from '../../shared/card-reads';
import { notifyPreferences } from '../../shared/notify-plan';
import { READ_DWELL_CHOICES } from '../../shared/view-prefs';
import { useSettings } from './context';
import { Group, SelectRow, SwitchRow, withSaved } from './rows';

export function NotificationsPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const s = t.settings;
  const { prefs, env, onPrefs, terminalSend } = useSettings();
  const want = notifyPreferences(prefs);
  const read = cardReadSettings(prefs);
  const dwell = read.dwellMs / 1000;
  // A reply goes to a terminal: both must be on for a reply field to show.
  const needs = [!want.finals, terminalSend === false] as const;
  const replyHint = needs.includes(true) && (
    <>
      {t.settingsMenu.items['notify-reply'].hint} {s.notifications.replyNeeds(...needs)}
    </>
  );
  return (
    <>
      {env.app && (
        <Group title={g.notify} anchor="notifications" note={s.notifications.historyNote}>
          {(['finals', 'calls', 'reply', 'sound'] as const).map((key) => (
            <SwitchRow
              key={key}
              id={`notify-${key}`}
              hint={(key === 'reply' && replyHint) || undefined}
              checked={want[key]}
              onChange={() => onPrefs({ notifications: { ...want, [key]: !want[key] } })}
            />
          ))}
        </Group>
      )}
      <Group title={g.reading} anchor="reading">
        <SwitchRow
          id="read-on-open"
          checked={read.enabled}
          onChange={() => onPrefs({ readOnOpen: !read.enabled })}
        />
        <SelectRow
          id="read-dwell"
          value={dwell}
          hint={dwell === 0 ? s.reading.nowHint : undefined}
          options={withSaved(READ_DWELL_CHOICES, dwell).map((n) => ({
            value: n,
            label: n === 0 ? s.reading.now : s.reading.seconds(n),
          }))}
          onChange={(readDwellSeconds) => onPrefs({ readDwellSeconds })}
        />
      </Group>
    </>
  );
}
