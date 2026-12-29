import { Fragment, useEffect, useId, useRef } from 'react';
import type { Preferences } from '../shared/types';
import type { SettingsSection } from '../shared/settings';
import { briefSettings } from '../shared/brief';
import {
  acceleratorLabel,
  nextTodoClashes,
  nextTodoSetting,
  quickSwitchSetting,
  shortcutState,
} from '../shared/quick-switch';
import {
  shortcutLabel,
  shortcutParts,
  shortcutsOf,
  type Shortcut,
  type ShortcutNeed,
  type ShortcutPart,
} from '../shared/shortcuts';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { isMac } from '../lib/platform';
import { useShortcutStatus } from '../lib/useShortcutStatus';
import { Modal } from './Modal';

/**
 * The keyboard shortcuts in four parts (#577), all drawn from src/shared/shortcuts.ts: the big
 * office's `?` and the terminal manager's ⌘/ open the same help, there with its own part first.
 */
export function ShortcutHelp({
  first,
  prefs,
  demo = false,
  onSettings,
  onClose,
}: {
  first?: ShortcutPart;
  /** Not read yet (the terminal manager asks for them): the global shortcuts' keys wait. */
  prefs: Preferences | undefined;
  /** The sample office: `prefs` are its own, so nothing is said of the person's settings. */
  demo?: boolean;
  onSettings: (section: SettingsSection) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const h = t.app.help;
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  // The list scrolls, not the dialog around it: the arrow keys and Page Down work at once.
  useEffect(() => list.current?.focus(), []);
  const parts = shortcutParts({
    first,
    desktop: !!api.quickSwitch,
    terminal: !!api.termManager,
  });
  const lacks: ShortcutNeed[] = [];
  if (!briefSettings(prefs?.sessionBrief).enabled) lacks.push('brief');
  if (!api.send) lacks.push('send');
  if (demo) lacks.push('global');
  return (
    <Modal title={h.title} onClose={onClose} wide passing>
      <div className="shortcut-grid" ref={list} tabIndex={0} role="group" aria-label={h.title}>
        <div className="shortcut-parts">
          {parts.map((part) => (
            <section key={part} aria-labelledby={`${id}-${part}`} data-shortcut-part={part}>
              <h3 id={`${id}-${part}`}>{h.parts[part]}</h3>
              <div className="shortcut-rows">
                {shortcutsOf(part, { mac: isMac, lacks }).map((row) =>
                  row.global ? (
                    <GlobalRow
                      key={row.id}
                      row={row}
                      global={row.global}
                      prefs={prefs}
                      onSettings={onSettings}
                    />
                  ) : (
                    <div key={row.id} data-shortcut={row.id}>
                      <RowText {...h.rows[row.id]} />
                      <span className="shortcut-keys">
                        {row.keys.map((keys, i) => (
                          <Fragment key={keys}>
                            {row.range && i > 0 && <span aria-hidden="true">–</span>}
                            <kbd>{shortcutLabel(keys, isMac)}</kbd>
                          </Fragment>
                        ))}
                      </span>
                    </div>
                  ),
                )}
              </div>
              {part === 'office' && <p className="shortcut-note">{h.note}</p>}
              {part === 'terminal' && first !== 'terminal' && (
                <p className="shortcut-note">{h.terminalNote}</p>
              )}
              {part === 'terminal' && !demo && prefs && prefs.builtinTerminal !== true && (
                <p className="shortcut-note">
                  {h.terminalOff}{' '}
                  <button
                    type="button"
                    className="shortcut-link"
                    onClick={() => onSettings('builtin')}
                  >
                    {h.terminalOn}
                  </button>
                </p>
              )}
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function RowText({ label, hint }: { label: string; hint: string }) {
  return (
    <span>
      <b>{label}</b>
      {hint && <small>{hint}</small>}
    </span>
  );
}

/** A global shortcut with the person's own keys; off or not registered, it says so. */
function GlobalRow({
  row,
  global,
  prefs,
  onSettings,
}: {
  row: Shortcut;
  global: NonNullable<Shortcut['global']>;
  prefs: Preferences | undefined;
  onSettings: (section: SettingsSection) => void;
}) {
  const { t } = useI18n();
  const h = t.app.help;
  const quick = quickSwitchSetting(prefs);
  const next = nextTodoSetting(prefs);
  const todo = global === 'nextTodo';
  const setting = todo ? next : quick;
  const status = useShortcutStatus(todo ? api.nextTodo : api.quickSwitch, setting);
  const state = shortcutState(setting, status, todo && nextTodoClashes(next, quick, isMac));
  const keys = acceleratorLabel(setting.keys, isMac);
  const { label, hint } = h.rows[row.id];
  const trouble =
    state === 'off'
      ? h.off
      : state === 'clash'
        ? t.palette.shortcutUsed(keys, h.rows.quickSwitch.label)
        : state === 'taken'
          ? t.palette.quickSwitch.taken(keys)
          : '';
  return (
    <div data-shortcut={row.id} data-state={prefs ? state : 'loading'}>
      <span>
        <b>{label}</b>
        {hint && <small>{hint}</small>}
        {prefs && trouble && <small className="shortcut-trouble">{trouble}</small>}
        <button
          type="button"
          className="shortcut-link"
          aria-label={`${label}: ${h.change}`}
          onClick={() => onSettings(todo ? 'next-todo' : 'quick-switch')}
        >
          {h.change}
        </button>
      </span>
      <span className="shortcut-keys">
        <kbd>{prefs ? keys : '…'}</kbd>
      </span>
    </div>
  );
}
