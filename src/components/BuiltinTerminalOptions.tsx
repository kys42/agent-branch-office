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
} from 'lucide-react';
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
import { builtinOptionRows } from '../shared/builtin-options';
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

/**
 * The built-in terminal's options (#535): Settings › 터미널 and the terminal manager's ⚙ panel
 * draw this one list, from the same shared preferences, saved through the same `onPrefs`. Which
 * rows show is `builtinOptionRows`; this only draws them.
 */
export function BuiltinTerminalOptions({
  prefs,
  onPrefs,
}: {
  prefs: Preferences | undefined;
  onPrefs: (change: PrefsChange) => unknown;
}) {
  const { t } = useI18n();
  const s = t.settings;
  const termFont = useTermFontSize();
  const termThemeNow = useTermTheme();
  const rows = builtinOptionRows(prefs);
  const row = (key: (typeof rows)[number]) => {
    switch (key) {
      case 'builtin-terminal-window':
        return (
          <>
            <AppWindow size={18} />
            <div>
              <b>{s.builtinTerminalWindow}</b>
              <p title={s.builtinTerminalWindowHint}>{s.builtinTerminalWindowHint}</p>
            </div>
            <Toggle
              checked={prefs?.builtinTerminalWindow !== false}
              label={s.builtinTerminalWindow}
              onChange={() =>
                onPrefs((p) => ({ builtinTerminalWindow: p?.builtinTerminalWindow === false }))
              }
            />
          </>
        );
      case 'builtin-terminal-open-in':
        return (
          <>
            <SquareTerminal size={18} />
            <div>
              <b>{s.builtinOpenIn}</b>
              <p title={s.builtinOpenInHint}>{s.builtinOpenInHint}</p>
            </div>
            <select
              aria-label={s.builtinOpenIn}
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
          </>
        );
      case 'builtin-terminal-on-top':
        return (
          <>
            <Layers size={18} />
            <div>
              <b>{s.builtinOnTop}</b>
              <p title={s.builtinOnTopHint}>{s.builtinOnTopHint}</p>
            </div>
            <Toggle
              checked={prefs?.builtinTerminalOnTop === true}
              label={s.builtinOnTop}
              onChange={() =>
                onPrefs((p) => ({ builtinTerminalOnTop: p?.builtinTerminalOnTop !== true }))
              }
            />
          </>
        );
      case 'builtin-terminal-preview':
        return (
          <>
            <SquareTerminal size={18} />
            <div>
              <b>{s.builtinPreview}</b>
              <p title={s.builtinPreviewHint}>{s.builtinPreviewHint}</p>
            </div>
            <select
              aria-label={s.builtinPreview}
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
          </>
        );
      case 'builtin-terminal-row-line':
        return (
          <>
            <Rows3 size={18} />
            <div>
              <b>{s.builtinRowLine}</b>
              <p title={s.builtinRowLineHint}>{s.builtinRowLineHint}</p>
            </div>
            <select
              aria-label={s.builtinRowLine}
              value={termRowLine(prefs?.builtinTerminalRowLine)}
              onChange={(e) => onPrefs({ builtinTerminalRowLine: termRowLine(e.target.value) })}
            >
              <option value="simple">{s.builtinRowLineSimple}</option>
              <option value="detail">{s.builtinRowLineDetail}</option>
            </select>
          </>
        );
      case 'builtin-terminal-fold-asleep':
        return (
          <>
            <ListCollapse size={18} />
            <div>
              <b>{s.builtinFoldAsleep}</b>
              <p title={s.builtinFoldAsleepHint}>{s.builtinFoldAsleepHint}</p>
            </div>
            <Toggle
              checked={builtinFoldAsleep(prefs)}
              label={s.builtinFoldAsleep}
              onChange={() =>
                onPrefs((p) => ({ builtinTerminalFoldAsleep: !builtinFoldAsleep(p) }))
              }
            />
          </>
        );
      case 'builtin-terminal-sleep':
        return (
          <>
            <Moon size={18} />
            <div>
              <b>{s.builtinSleep}</b>
              <p title={s.builtinSleepHint}>{s.builtinSleepHint}</p>
            </div>
            <Toggle
              checked={builtinSleepChosen(prefs)}
              label={s.builtinSleep}
              onChange={() => onPrefs((p) => ({ builtinTerminalSleep: !builtinSleepChosen(p) }))}
            />
          </>
        );
      case 'builtin-terminal-sleep-minutes':
        return (
          <>
            <Timer size={18} />
            <div>
              <b>{s.builtinSleepMinutes}</b>
              <p title={s.builtinSleepMinutesHint}>{s.builtinSleepMinutesHint}</p>
            </div>
            <select
              aria-label={s.builtinSleepMinutes}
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
          </>
        );
      case 'builtin-terminal-restore':
        return (
          <>
            <RotateCw size={18} />
            <div>
              <b>{s.builtinRestore}</b>
              <p title={s.builtinRestoreHint}>{s.builtinRestoreHint}</p>
            </div>
            <Toggle
              checked={prefs?.builtinTerminalRestoreAfterRestart !== false}
              label={s.builtinRestore}
              onChange={() =>
                onPrefs((p) => ({
                  builtinTerminalRestoreAfterRestart:
                    p?.builtinTerminalRestoreAfterRestart === false,
                }))
              }
            />
          </>
        );
      case 'builtin-terminal-restore-resume':
        return (
          <>
            <ListRestart size={18} />
            <div>
              <b>{s.builtinRestoreResume}</b>
              <p title={s.builtinRestoreResumeHint}>{s.builtinRestoreResumeHint}</p>
            </div>
            <select
              aria-label={s.builtinRestoreResume}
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
          </>
        );
      case 'builtin-terminal-daemon-update':
        return (
          <>
            <RefreshCcw size={18} />
            <div>
              <b>{t.termDaemon.mode}</b>
              <p title={t.termDaemon.modeHint}>{t.termDaemon.modeHint}</p>
            </div>
            <select
              aria-label={t.termDaemon.mode}
              value={daemonUpdateMode(prefs?.builtinTerminalDaemonUpdate)}
              onChange={(e) =>
                onPrefs({ builtinTerminalDaemonUpdate: daemonUpdateMode(e.target.value) })
              }
            >
              <option value="auto">{t.termDaemon.modeAuto}</option>
              <option value="ask">{t.termDaemon.modeAsk}</option>
            </select>
          </>
        );
      case 'term-font-size':
        return (
          <>
            <ALargeSmall size={18} />
            <div>
              <b>{s.termFontSize}</b>
              <p title={s.termFontSizeHint}>{s.termFontSizeHint}</p>
            </div>
            <select
              aria-label={s.termFontSize}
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
          </>
        );
      case 'term-theme':
        return (
          <>
            <Palette size={18} />
            <div>
              <b>{s.termTheme}</b>
              <p title={s.termThemeHint}>{s.termThemeHint}</p>
            </div>
            <div className="term-theme-pick">
              <TermThemeSwatch choice={termThemeNow} label={s.termThemePreview} />
              <select
                aria-label={s.termTheme}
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
          </>
        );
    }
  };
  return (
    <>
      {rows.map((key) => (
        <div
          key={key}
          className={`setting-row${key === 'term-theme' ? ' term-theme-row' : ''}`}
          data-setting={key}
        >
          {row(key)}
        </div>
      ))}
    </>
  );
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
