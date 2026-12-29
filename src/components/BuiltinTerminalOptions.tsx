import {
  ALargeSmall,
  AppWindow,
  Layers,
  ListCollapse,
  ListRestart,
  Moon,
  Palette,
  RefreshCcw,
  RotateCw,
  Rows3,
  SquareTerminal,
  Timer,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { Preferences } from '../shared/types';
import {
  BUILTIN_SLEEP_MINUTES,
  builtinFoldAsleep,
  builtinSleepChosen,
  builtinSleepMinutes,
  RESTORE_RESUME_MODES,
  restoreResumeMode,
  TERM_PREVIEW_MODES,
  termRowLine,
} from '../shared/term-list';
import { daemonUpdateMode } from '../shared/term-daemon';
import { builtinOptionRows, type BuiltinOptionRow } from '../shared/builtin-options';
import {
  TERM_PALETTES,
  TERM_THEME_CHOICES,
  termThemeChoice,
  type TermThemeChoice,
} from '../shared/term-theme';
import { TERM_FONT } from '../shared/term-keys';
import { useI18n } from '../lib/i18n';
import { setTermFontSize, useTermFontSize } from '../lib/termFont';
import { setTermTheme, useActiveTermTheme, useTermTheme } from '../lib/termTheme';
import { Toggle } from './Toggle';

/**
 * A change to save: the values, or (a switch) made from the latest preferences when it is saved,
 * so a switch flips what is set now rather than what this page last showed.
 */
export type PrefsChange =
  Partial<Preferences> | ((latest: Preferences | undefined) => Partial<Preferences>);

/** The values of a change, against these preferences. */
export const prefsPatch = (change: PrefsChange, latest: Preferences | undefined) =>
  typeof change === 'function' ? change(latest) : change;

const ROW_ICONS: Record<BuiltinOptionRow, LucideIcon> = {
  'builtin-terminal-window': AppWindow,
  'builtin-terminal-open-in': SquareTerminal,
  'builtin-terminal-on-top': Layers,
  'builtin-terminal-row-line': Rows3,
  'builtin-terminal-preview': SquareTerminal,
  'builtin-terminal-fold-asleep': ListCollapse,
  'builtin-terminal-sleep': Moon,
  'builtin-terminal-sleep-minutes': Timer,
  'builtin-terminal-restore': RotateCw,
  'builtin-terminal-restore-resume': ListRestart,
  'builtin-terminal-daemon-update': RefreshCcw,
  'term-font-size': ALargeSmall,
  'term-theme': Palette,
};

/**
 * The control of each built-in terminal option (#535), without its words: Settings › 내장 터미널
 * and the terminal manager's ⚙ panel draw the same ones from the same shared preferences, saved
 * through the same `onPrefs`.
 */
export function useBuiltinOptionControls(
  prefs: Preferences | undefined,
  onPrefs: (change: PrefsChange) => unknown,
): (row: BuiltinOptionRow) => ReactNode {
  const { t } = useI18n();
  const s = t.settings;
  const termFont = useTermFontSize();
  const termThemeNow = useTermTheme();
  return (row) => {
    const label = t.settingsMenu.items[row].label;
    switch (row) {
      case 'builtin-terminal-window':
        return (
          <Toggle
            checked={prefs?.builtinTerminalWindow !== false}
            label={label}
            onChange={() =>
              onPrefs((p) => ({ builtinTerminalWindow: p?.builtinTerminalWindow === false }))
            }
          />
        );
      case 'builtin-terminal-open-in':
        return (
          <select
            aria-label={label}
            value={prefs?.builtinTerminalOpenIn ?? 'manager'}
            onChange={(e) =>
              onPrefs({
                builtinTerminalOpenIn: e.target.value === 'window' ? 'window' : 'manager',
              })
            }
          >
            <option value="manager">{s.builtinOpenInManager}</option>
            <option value="window">{s.builtinOpenInWindow}</option>
          </select>
        );
      case 'builtin-terminal-on-top':
        return (
          <Toggle
            checked={prefs?.builtinTerminalOnTop === true}
            label={label}
            onChange={() =>
              onPrefs((p) => ({ builtinTerminalOnTop: p?.builtinTerminalOnTop !== true }))
            }
          />
        );
      case 'builtin-terminal-row-line':
        return (
          <select
            aria-label={label}
            value={termRowLine(prefs?.builtinTerminalRowLine)}
            onChange={(e) => onPrefs({ builtinTerminalRowLine: termRowLine(e.target.value) })}
          >
            <option value="simple">{s.builtinRowLineSimple}</option>
            <option value="detail">{s.builtinRowLineDetail}</option>
          </select>
        );
      case 'builtin-terminal-preview':
        return (
          <select
            aria-label={label}
            value={prefs?.builtinTerminalPreview ?? 'message'}
            onChange={(e) =>
              onPrefs({
                builtinTerminalPreview: TERM_PREVIEW_MODES.find((m) => m === e.target.value),
              })
            }
          >
            <option value="message">{s.builtinPreviewMessage}</option>
            <option value="screen">{s.builtinPreviewScreen}</option>
            <option value="off">{s.builtinPreviewOff}</option>
          </select>
        );
      case 'builtin-terminal-fold-asleep':
        return (
          <Toggle
            checked={builtinFoldAsleep(prefs)}
            label={label}
            onChange={() => onPrefs((p) => ({ builtinTerminalFoldAsleep: !builtinFoldAsleep(p) }))}
          />
        );
      case 'builtin-terminal-sleep':
        return (
          <Toggle
            checked={builtinSleepChosen(prefs)}
            label={label}
            onChange={() => onPrefs((p) => ({ builtinTerminalSleep: !builtinSleepChosen(p) }))}
          />
        );
      case 'builtin-terminal-sleep-minutes':
        return (
          <select
            aria-label={label}
            value={builtinSleepMinutes(prefs?.builtinTerminalSleepMinutes)}
            onChange={(e) =>
              onPrefs({
                builtinTerminalSleepMinutes: builtinSleepMinutes(Number(e.target.value)),
              })
            }
          >
            {BUILTIN_SLEEP_MINUTES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {s.builtinSleepAfter(minutes)}
              </option>
            ))}
          </select>
        );
      case 'builtin-terminal-restore':
        return (
          <Toggle
            checked={prefs?.builtinTerminalRestoreAfterRestart !== false}
            label={label}
            onChange={() =>
              onPrefs((p) => ({
                builtinTerminalRestoreAfterRestart: p?.builtinTerminalRestoreAfterRestart === false,
              }))
            }
          />
        );
      case 'builtin-terminal-restore-resume':
        return (
          <select
            aria-label={label}
            value={restoreResumeMode(prefs?.builtinTerminalRestoreResume)}
            onChange={(e) =>
              onPrefs({ builtinTerminalRestoreResume: restoreResumeMode(e.target.value) })
            }
          >
            {RESTORE_RESUME_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {
                  {
                    ask: s.builtinRestoreResumeAsk,
                    always: s.builtinRestoreResumeAlways,
                    never: s.builtinRestoreResumeNever,
                  }[mode]
                }
              </option>
            ))}
          </select>
        );
      case 'builtin-terminal-daemon-update':
        return (
          <select
            aria-label={label}
            value={daemonUpdateMode(prefs?.builtinTerminalDaemonUpdate)}
            onChange={(e) =>
              onPrefs({ builtinTerminalDaemonUpdate: daemonUpdateMode(e.target.value) })
            }
          >
            <option value="auto">{t.termDaemon.modeAuto}</option>
            <option value="ask">{t.termDaemon.modeAsk}</option>
          </select>
        );
      case 'term-font-size':
        return (
          <select
            aria-label={label}
            value={termFont}
            onChange={(e) => setTermFontSize(Number(e.target.value))}
          >
            {Array.from(
              { length: TERM_FONT.max - TERM_FONT.min + 1 },
              (_, i) => TERM_FONT.min + i,
            ).map((px) => (
              <option key={px} value={px}>
                {px}px
              </option>
            ))}
          </select>
        );
      case 'term-theme':
        return (
          <div className="term-theme-pick">
            <TermThemeSwatch choice={termThemeNow} label={s.termThemePreview} />
            <select
              aria-label={label}
              value={termThemeNow}
              onChange={(e) => setTermTheme(termThemeChoice(e.target.value))}
            >
              {TERM_THEME_CHOICES.map((choice) => (
                <option key={choice} value={choice}>
                  {s.termThemes[choice]}
                </option>
              ))}
            </select>
          </div>
        );
    }
  };
}

/** The ⚙ panel's rows: every option that shows now (`builtinOptionRows`), each with its icon. */
export function BuiltinTerminalOptions({
  prefs,
  onPrefs,
}: {
  prefs: Preferences | undefined;
  onPrefs: (change: PrefsChange) => unknown;
}) {
  const { t } = useI18n();
  const control = useBuiltinOptionControls(prefs, onPrefs);
  return builtinOptionRows(prefs).map((id) => {
    const Icon = ROW_ICONS[id];
    const { label, hint, more } = t.settingsMenu.items[id];
    return (
      <div
        key={id}
        className={`setting-row${id === 'term-theme' ? ' term-theme-row' : ''}`}
        data-setting={id}
      >
        <Icon size={18} />
        <div>
          <b>{label}</b>
          <p title={[hint, more].filter(Boolean).join(' ')}>{hint}</p>
        </div>
        {control(id)}
      </div>
    );
  });
}

/**
 * A few cells of the chosen terminal theme: its background, text, prompt colours and the panel
 * beside it, so the choice reads without opening a terminal. `system` shows what it draws now.
 */
function TermThemeSwatch({ choice, label }: { choice: TermThemeChoice; label: string }) {
  const drawn = useActiveTermTheme();
  const p = TERM_PALETTES[choice === 'system' ? drawn : choice];
  const x = p.xterm;
  return (
    <span
      className="term-theme-swatch"
      role="img"
      aria-label={label}
      data-term-swatch={choice}
      style={{ background: x.background, borderColor: p.chrome.bg1 }}
    >
      <i style={{ background: p.chrome.bg1 }} />
      <b style={{ color: x.green }}>$</b>
      <b style={{ color: x.foreground }}>ls</b>
      <b style={{ color: x.blue }}>src</b>
      <b style={{ color: x.red }}>!</b>
    </span>
  );
}
