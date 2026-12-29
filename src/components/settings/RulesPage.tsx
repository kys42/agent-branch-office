import { X } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { shortPath } from '../../lib/format';
import { durationLabel, officeSchedule } from '../../shared/lifecycle';
import { projectKey } from '../../shared/office';
import { HELPER_RETAIN_CHOICES, HELPER_STACK_CHOICES, viewPrefs } from '../../shared/view-prefs';
import { isCustomZone, ruleZoneKey, ZONE_MATCH_LABELS } from '../../shared/zones';
import { useSettings } from './context';
import { Advanced, Group, Row, SelectRow, SwitchRow, withSaved } from './rows';

export function RulesPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const s = t.settings;
  const { prefs: p, onPrefs } = useSettings();
  const view = viewPrefs(p);
  const standby = p.standbyHours ?? 4;
  const archive = p.archiveDays ?? 7;
  const ready = p.readyMinutes ?? 30;
  const bubble = p.bubbleHours ?? 3;
  const retain = Math.round(view.helperUnfinishedMs / 60_000);
  return (
    <>
      <Group title={g.time} anchor="office">
        <SelectRow
          id="standby"
          value={standby}
          options={withSaved([1, 2, 4, 8, 24, 48, 72, 168, 336, 720, 2160], standby).map((h) => ({
            value: h,
            label: s.office.after(durationLabel(h)),
          }))}
          onChange={(standbyHours) =>
            onPrefs({
              standbyHours,
              archiveDays: Math.max(archive, Math.floor(standbyHours / 24) + 1),
              // Standing by must end before going home.
              ...(ready >= standbyHours * 60 ? { readyMinutes: 30 } : {}),
            })
          }
        />
        <SwitchRow
          id="auto-archive"
          checked={p.autoArchive !== false}
          onChange={() =>
            onPrefs({
              autoArchive: p.autoArchive === false,
              archiveDays: Math.max(archive, Math.floor(standby / 24) + 1),
            })
          }
        />
        <SelectRow
          id="archive-days"
          value={archive}
          options={withSaved([1, 3, 7, 14, 30, 60, 90, 180, 365], archive).map((d) => ({
            value: d,
            label: s.office.afterDays(d),
            disabled: d * 24 <= standby,
          }))}
          onChange={(archiveDays) => onPrefs({ archiveDays })}
        />
        <p className="office-schedule-preview" aria-live="polite">
          {s.office.schedule(officeSchedule(p))}
        </p>
      </Group>
      <Group title={g.seats}>
        <SwitchRow
          id="helper-desks"
          checked={view.helperDesks}
          onChange={() => onPrefs({ helperDesks: !view.helperDesks })}
        />
      </Group>
      <Group title={g.zones} anchor="zones" className="zone-settings">
        <Row id="zones" below={<Zones />} />
      </Group>
      <Advanced route={{ page: 'rules' }}>
        <SelectRow
          id="bubble"
          value={bubble}
          options={withSaved([1, 3, 6, 12, 24], bubble).map((h) => ({
            value: h,
            label: s.office.hours(h),
          }))}
          onChange={(bubbleHours) => onPrefs({ bubbleHours })}
        />
        <SelectRow
          id="ready"
          value={ready}
          options={withSaved([10, 20, 30, 60], ready).map((min) => ({
            value: min,
            label: s.office.forMinutes(min),
            disabled: min >= standby * 60,
          }))}
          onChange={(readyMinutes) => onPrefs({ readyMinutes })}
        />
        <SelectRow
          id="helper-stack"
          value={view.helperStackAt}
          options={HELPER_STACK_CHOICES.map((n) => ({ value: n, label: s.helpers.people(n) }))}
          onChange={(helperStackAt) => onPrefs({ helperStackAt })}
        />
        <SelectRow
          id="helper-retain"
          value={retain}
          options={withSaved(HELPER_RETAIN_CHOICES, retain).map((min) => ({
            value: min,
            label: s.helpers.minutes(min),
          }))}
          onChange={(helperRetainMinutes) => onPrefs({ helperRetainMinutes })}
        />
        <SwitchRow
          id="ranking"
          checked={p.sessionUsageRanking !== false}
          onChange={() => onPrefs({ sessionUsageRanking: p.sessionUsageRanking === false })}
        />
      </Advanced>
    </>
  );
}

/** The zones the person split, each with its rules: renamed in place, a rule removed by a press. */
function Zones() {
  const { t } = useI18n();
  const s = t.settings;
  const { snapshot, prefs: p, onPrefs } = useSettings();
  const zoneRules = p.zoneRules ?? [];
  const zones = [...new Set(zoneRules.map(ruleZoneKey))].sort(
    (a, b) => Number(isCustomZone(b)) - Number(isCustomZone(a)) || a.localeCompare(b),
  );
  const members = (key: string) =>
    snapshot.sessions.filter(
      (x) => x.area && projectKey(x) === key && x.zone === 'office' && !x.attachedTo,
    ).length;
  if (!zones.length) return <p className="settings-empty">{s.zones.empty}</p>;
  return (
    <ul className="zone-list">
      {zones.map((key) => {
        const rules = zoneRules.filter((r) => ruleZoneKey(r) === key);
        const name = rules[0].name;
        return (
          <li key={key}>
            <div className="zone-list-head">
              {isCustomZone(key) && !p.privacy ? (
                <input
                  aria-label={s.zones.nameAria(name)}
                  defaultValue={name}
                  maxLength={40}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    if (!next) e.target.value = name;
                    else if (next !== name)
                      onPrefs({
                        zoneRules: zoneRules.map((r) =>
                          ruleZoneKey(r) === key ? { ...r, name: next } : r,
                        ),
                      });
                  }}
                  onKeyDown={(e) =>
                    e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()
                  }
                />
              ) : (
                <b title={isCustomZone(key) ? undefined : s.zones.projectRuleTitle}>
                  {p.privacy ? s.zones.hidden : name}
                  {!isCustomZone(key) && <em>{s.zones.projectZone}</em>}
                </b>
              )}
              <small>{s.zones.sent(members(key))}</small>
            </div>
            <div className="project-chips">
              {rules.map((r) => (
                <button
                  type="button"
                  key={r.id}
                  title={s.zones.removeRule(p.privacy ? s.zones.hidden : r.value)}
                  onClick={() => onPrefs({ zoneRules: zoneRules.filter((x) => x.id !== r.id) })}
                >
                  {ZONE_MATCH_LABELS[r.match]} ·{' '}
                  {p.privacy
                    ? s.zones.hidden
                    : r.match === 'session'
                      ? s.zones.oneSession
                      : r.match === 'branch'
                        ? r.value
                        : shortPath(r.value)}
                  <X size={11} />
                </button>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
