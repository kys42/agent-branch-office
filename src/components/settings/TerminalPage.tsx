import { useI18n } from '../../lib/i18n';
import { isWindows } from '../../lib/platform';
import type { SettingId } from '../../shared/settings';
import { builtinSleepOn } from '../../shared/term-list';
import { BUILTIN_OPTION_ROWS, type BuiltinOptionRow } from '../../shared/builtin-options';
import { prefsPatch, useBuiltinOptionControls } from '../BuiltinTerminalOptions';
import { BuiltinTerminals } from '../BuiltinTerminals';
import { settingItem } from '../../shared/settings';
import { useSettings } from './context';
import { Advanced, Group, Row, SwitchRow } from './rows';

const isOption = (id: SettingId): id is BuiltinOptionRow =>
  (BUILTIN_OPTION_ROWS as readonly string[]).includes(id);
/** Its options on this page: the usual ones, and those under Advanced (the registry says). */
const BASIC = (
  [
    'builtin-terminal-window',
    'builtin-terminal-open-in',
    'builtin-terminal-sleep',
    'builtin-terminal-sleep-minutes',
  ] as SettingId[]
).filter(isOption);
const FINE = BUILTIN_OPTION_ROWS.filter((id) => settingItem(id).advanced);

/**
 * The built-in terminal, its options and the sessions running in it (macOS and Linux), and what
 * every terminal follows. Those stay while it is off: the mini terminal uses them too.
 */
export function TerminalPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const { prefs, env, onPrefs } = useSettings();
  const on = prefs.builtinTerminal === true;
  const control = useBuiltinOptionControls(prefs, (change) => onPrefs(prefsPatch(change, prefs)));
  const option = (id: BuiltinOptionRow) => (
    <Row key={id} id={id} className={id === 'term-theme' ? 'term-theme-row' : ''}>
      {control(id)}
    </Row>
  );
  return (
    <>
      {env.builtin ? (
        <Group anchor="builtin" note={!on && t.settingsMenu.offNote}>
          <SwitchRow
            id="builtin-terminal"
            checked={on}
            onChange={() => onPrefs({ builtinTerminal: !on })}
          />
        </Group>
      ) : (
        <p className="settings-note" data-guide-section="builtin" tabIndex={-1}>
          {isWindows && env.send ? t.settings.builtinUnsupported : t.settings.terminalDesktopOnly}
        </p>
      )}
      {env.builtin && on && <Group title={g.basics}>{BASIC.map(option)}</Group>}
      {env.builtinList && (
        <BuiltinTerminals
          enabled={on}
          privacy={prefs.privacy}
          sleepOn={builtinSleepOn(prefs)}
          title={g.running}
        />
      )}
      {(env.builtin || env.send) && (
        <Group title={g.everyTerminal}>
          {env.builtin && option('term-font-size')}
          {env.builtin && option('term-theme')}
          <SwitchRow
            id="tmux-skip"
            checked={prefs.tmuxSkipPermissions === true}
            onChange={() => onPrefs({ tmuxSkipPermissions: !prefs.tmuxSkipPermissions })}
          />
        </Group>
      )}
      <Advanced route={{ page: 'terminal' }}>{FINE.map(option)}</Advanced>
    </>
  );
}
