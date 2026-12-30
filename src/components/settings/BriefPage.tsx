import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  BRIEF_DEFAULT_MODEL,
  BRIEF_ENGINES,
  BRIEF_SECTIONS,
  averageInput,
  briefSettings,
  type BriefEngine,
  type BriefUsageSummary,
  type BriefUsageTotals,
  type SessionBriefSettings,
} from '../../shared/brief';
import type { Preferences } from '../../shared/types';
import { useI18n } from '../../lib/i18n';
import { compact } from '../../lib/format';
import { api } from '../../lib/api';
import { Modal } from '../Modal';
import { usePageActive, useSettings } from './context';
import { Group, Row, SelectRow, SwitchRow } from './rows';

const MODEL_OK = /^(?:[A-Za-z0-9][\w.:@/[\]-]*)?$/;

/**
 * The session brief's switch (beta, #462), for its page and the settings home alike: the first
 * time it is turned on, a note says that conversation text goes to the engine's provider, and
 * nothing is saved until the person agrees.
 */
export function useBriefSwitch(
  value: SessionBriefSettings | undefined,
  onPrefs: (p: Partial<Preferences>) => Promise<boolean>,
): { toggle: () => void; dialog: ReactNode } {
  const { t } = useI18n();
  const s = t.brief.settings;
  const resolved = briefSettings(value);
  const [asking, setAsking] = useState(false);
  // The engine the note asks about: chosen before anything is sent.
  const [engine, setEngine] = useState<BriefEngine>('claude');
  const toggle = () => {
    if (resolved.enabled) return void onPrefs({ sessionBrief: { enabled: false } });
    if (!resolved.noticeSeen) {
      setEngine(resolved.engine);
      return setAsking(true);
    }
    void onPrefs({ sessionBrief: { enabled: true } });
  };
  const close = useCallback(() => setAsking(false), []);
  const dialog = asking && (
    <Modal title={s.noticeTitle} onClose={close}>
      <div className="brief-notice">
        <label className="brief-notice-engine">
          <span>{s.engine}</span>
          <select
            aria-label={s.engine}
            value={engine}
            onChange={(e) => setEngine(e.target.value as BriefEngine)}
          >
            {BRIEF_ENGINES.map((e) => (
              <option key={e} value={e}>
                {t.brief.engines[e]}
              </option>
            ))}
          </select>
        </label>
        <p>{s.noticeBody(t.brief.engines[engine])}</p>
        <div className="empty-actions">
          <button className="button subtle" onClick={close}>
            {s.noticeCancel}
          </button>
          <button
            className="button primary"
            onClick={() => {
              close();
              void onPrefs({ sessionBrief: { enabled: true, noticeSeen: true, engine } });
            }}
          >
            {s.noticeAccept}
          </button>
        </div>
      </div>
    </Modal>
  );
  return { toggle, dialog };
}

/** Its switch, the engine and its model, what the panel shows, and what every run used. */
export function BriefPage() {
  const { t } = useI18n();
  const s = t.brief.settings;
  const g = t.settingsMenu.sections;
  const { prefs, env, snapshot, onPrefs, toggleBrief } = useSettings();
  const value = prefs.sessionBrief;
  const active = usePageActive();
  const resolved = briefSettings(value);
  // Only what changed: the store merges it into the saved settings (never this window's copy).
  const save = (patch: SessionBriefSettings) => onPrefs({ sessionBrief: patch });
  const { engine } = resolved;
  const modelKey = engine === 'claude' ? 'claudeModel' : 'codexModel';
  const saved = value?.[modelKey] ?? BRIEF_DEFAULT_MODEL[engine];
  const [model, setModel] = useState(saved);
  // Again when the engine or a saved model changes (another window may have changed it).
  useEffect(() => setModel(saved), [engine, value?.claudeModel, value?.codexModel]);
  const modelOk = MODEL_OK.test(model.trim());
  return (
    <>
      <Group anchor="brief" note={!resolved.enabled && t.settingsMenu.offNote}>
        <SwitchRow id="brief" checked={resolved.enabled} onChange={toggleBrief} />
      </Group>
      {resolved.enabled && (
        <>
          <Group title={g.briefHow}>
            <SelectRow
              id="brief-engine"
              value={engine}
              options={BRIEF_ENGINES.map((e) => ({ value: e, label: t.brief.engines[e] }))}
              onChange={(next) => void save({ engine: next })}
            />
            <Row
              id="brief-model"
              hint={modelOk ? s.modelHint(BRIEF_DEFAULT_MODEL[engine]) : s.modelInvalid}
            >
              <input
                className="brief-model"
                aria-label={s.model}
                aria-invalid={!modelOk}
                value={model}
                maxLength={80}
                spellCheck={false}
                placeholder={BRIEF_DEFAULT_MODEL[engine] || 'default'}
                onChange={(e) => setModel(e.target.value)}
                onBlur={() => {
                  const next = model.trim();
                  if (modelOk && next !== saved) void save({ [modelKey]: next });
                }}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            </Row>
            <Row id="brief-triggers" />
          </Group>
          <Group title={g.briefPanel}>
            <Row
              id="brief-sections"
              below={
                <fieldset className="brief-display">
                  <legend className="sr-only">{s.display}</legend>
                  {BRIEF_SECTIONS.map((key) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={!resolved.hidden.has(key)}
                        onChange={(e) =>
                          void save({
                            hidden: e.target.checked
                              ? [...resolved.hidden].filter((x) => x !== key)
                              : [...resolved.hidden, key],
                          })
                        }
                      />
                      {t.brief.panel.sections[key]}
                    </label>
                  ))}
                </fieldset>
              }
            />
            <SwitchRow
              id="brief-collapsed"
              checked={resolved.startCollapsed}
              onChange={() => void save({ startCollapsed: !resolved.startCollapsed })}
            />
          </Group>
          {env.live && (
            <Group title={g.briefUsage}>
              {/* The usage ledger is read only while this page is in sight. */}
              <Row id="brief-usage" below={active && <BriefUsage stamp={snapshot.briefStamp} />} />
            </Group>
          )}
        </>
      )}
    </>
  );
}

/** Today, the last 7 days and all time, from the runs' own reports (read while shown). */
function BriefUsage({ stamp }: { stamp?: string }) {
  const { t } = useI18n();
  const s = t.brief.settings;
  const [usage, setUsage] = useState<BriefUsageSummary | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!api.briefUsage) return;
    let live = true;
    api
      .briefUsage()
      .then((u) => {
        if (!live) return;
        setUsage(u);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [stamp]);
  const row = (label: string, u: BriefUsageTotals) => (
    <tr key={label}>
      <th scope="row">{label}</th>
      <td>{s.runs(u.runs, u.failed)}</td>
      <td>{s.tokens(compact(u.inputTokens), compact(u.outputTokens))}</td>
      <td>{u.runs ? s.avgInput(compact(averageInput(u))) : ''}</td>
      <td>
        {u.costUsd === null ? s.noCost : s.cost(u.costUsd.toFixed(u.costUsd < 1 ? 4 : 2))}
        {u.costUsd !== null && u.uncosted > 0 && <small> {s.partialCost(u.uncosted)}</small>}
      </td>
    </tr>
  );
  if (failed) return <p className="inline-error">{s.usageError}</p>;
  return (
    usage && (
      // Wider than a narrow window: it scrolls by itself, also with the keyboard.
      <div className="brief-usage" tabIndex={0} role="region" aria-label={s.usage}>
        <table>
          <tbody>
            {row(s.today, usage.today)}
            {row(s.week, usage.week)}
            {row(s.all, usage.all)}
            {BRIEF_ENGINES.map((e) => row(t.brief.engines[e], usage.byEngine[e]))}
          </tbody>
        </table>
      </div>
    )
  );
}
