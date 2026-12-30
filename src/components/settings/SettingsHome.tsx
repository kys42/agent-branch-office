import { useId, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { briefSettings } from '../../shared/brief';
import type { FederationState } from '../../shared/federation';
import type { MobileSettings } from '../../shared/mobile';
import { quickSwitchSetting } from '../../shared/quick-switch';
import {
  pageOffered,
  SETTINGS_GROUPS,
  type SettingsGroupId,
  type SettingsPage,
} from '../../shared/settings';
import { settingsState } from '../../shared/settings-state';
import { menuText } from '../../shared/settings-text';
import { Toggle } from '../Toggle';
import { useReadInSight, useSettings } from './context';
import { PAGE_ICONS } from './icons';

/**
 * The phone's and the other offices' state. Neither says when another window changed it (the
 * offices do through the snapshot while they are on), so it is read again whenever it is looked at.
 */
function useConnections() {
  const { env, snapshot } = useSettings();
  const [mobile, setMobile] = useState<MobileSettings>();
  const [federation, setFederation] = useState<FederationState>();
  // Only the latest reading counts: an older one may answer after it.
  const latest = useRef(0);
  useReadInSight(() => {
    const mine = ++latest.current;
    if (env.phone)
      void api.mobile!({ action: 'state' }).then(
        (s) => mine === latest.current && setMobile(s),
        // Not read: the row says nothing rather than something old.
        () => mine === latest.current && setMobile(undefined),
      );
    if (env.federation && !snapshot.federation)
      void api.federation!({ action: 'state' }).then(
        (s) => mine === latest.current && setFederation(s),
        () => mine === latest.current && setFederation(undefined),
      );
  }, `${env.phone} ${env.federation} ${!snapshot.federation}`);
  return { mobile, federation: snapshot.federation ?? federation };
}

/** Every menu, in three groups: what it is, how it is set now, and a switch for the big three. */
export function SettingsHome() {
  const { t } = useI18n();
  const menu = t.settingsMenu;
  const now = useSettings();
  const { env, prefs, onPrefs } = now;
  const connections = useConnections();
  const switches: Partial<Record<SettingsPage, HomeSwitch>> = {
    // Conversation text leaves the computer once it is on: said before the switch is pressed.
    brief: {
      on: briefSettings(prefs.sessionBrief).enabled,
      toggle: now.toggleBrief,
      warn: menu.briefWarn,
    },
    ...(env.builtin
      ? {
          terminal: {
            on: prefs.builtinTerminal === true,
            toggle: () => void onPrefs({ builtinTerminal: !prefs.builtinTerminal }),
          },
        }
      : {}),
    quick: {
      on: quickSwitchSetting(prefs).enabled,
      toggle: () => void onPrefs({ quickSwitch: !quickSwitchSetting(prefs).enabled }),
    },
  };
  return (Object.keys(SETTINGS_GROUPS) as SettingsGroupId[]).map((group) => {
    const pages = SETTINGS_GROUPS[group].filter((page) => pageOffered(page, env));
    if (!pages.length) return null;
    return (
      <section className="settings-group" key={group} aria-label={menu.groups[group]}>
        <header>
          <h2>{menu.groups[group]}</h2>
        </header>
        <div className="settings-list">
          {pages.map((page) => (
            <HomeRow
              key={page}
              page={page}
              control={switches[page]}
              state={
                switches[page]
                  ? null
                  : settingsState(page, t, {
                      prefs,
                      env,
                      terminalSend: now.terminalSend,
                      answers: now.answers,
                      connectors: now.snapshot.connectors,
                      release: now.release.answer,
                      ...connections,
                    })
              }
            />
          ))}
        </div>
      </section>
    );
  });
}

interface HomeSwitch {
  on: boolean;
  toggle: () => void;
  /** In sight while it is off. */
  warn?: string;
}

/**
 * One menu. The button covers the whole row (its `::after`), and the switch sits above it: two
 * controls side by side, never one inside the other.
 */
function HomeRow({
  page,
  state,
  control,
}: {
  page: SettingsPage;
  state: string | null;
  control?: HomeSwitch;
}) {
  const { t } = useI18n();
  const { env, open } = useSettings();
  const id = useId();
  const menu = t.settingsMenu;
  const { label, hint, tag } = menuText(page, menu, env);
  const warn = control && !control.on ? control.warn : undefined;
  const Icon = PAGE_ICONS[page];
  return (
    <div className="settings-home-row" data-settings-row={page}>
      <button
        type="button"
        className="settings-nav-row"
        data-settings-page={page}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-hint ${warn ? `${id}-warn ` : ''}${id}-state`}
        onClick={() => open({ page })}
      >
        <span className="settings-icon" aria-hidden="true">
          <Icon size={17} />
        </span>
        <span className="settings-nav-text">
          <span className="settings-nav-name">
            <b id={`${id}-name`}>{label}</b>
            {tag && <em>{tag}</em>}
          </span>
          <span id={`${id}-hint`}>{hint}</span>
          {warn && (
            <span id={`${id}-warn`} className="settings-nav-warn">
              {warn}
            </span>
          )}
        </span>
        <span className="settings-value" id={`${id}-state`}>
          {state}
        </span>
      </button>
      {control && (
        <Toggle
          checked={control.on}
          label={label}
          describedBy={warn && `${id}-warn`}
          onChange={control.toggle}
        />
      )}
      <ChevronRight className="settings-chevron" size={16} aria-hidden="true" />
    </div>
  );
}
