import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Keyboard, ListTodo } from 'lucide-react';
import type { OfficeAPI, Preferences, ShortcutStatus } from '../shared/types';
import {
  acceleratorFromKeys,
  acceleratorLabel,
  NEXT_TODO_DEFAULT,
  nextTodoClashes,
  nextTodoSetting,
  QUICK_SWITCH_DEFAULT,
  quickSwitchSetting,
  sameKeys,
  type ShortcutSetting,
} from '../shared/quick-switch';
import { api } from '../lib/api';
import { isMac } from '../lib/platform';
import { useI18n } from '../lib/i18n';

/**
 * Settings: the app's global shortcuts, desktop only — the dock's quick switch (#466) and next
 * to-do (#574), each on or off with its own keys. The two never share the same keys.
 */
export function ShortcutSettings({
  prefs,
  onPrefs,
}: {
  prefs: Preferences | undefined;
  onPrefs: (p: Partial<Preferences>) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const quick = quickSwitchSetting(prefs);
  const next = nextTodoSetting(prefs);
  const p = t.palette;
  return (
    <>
      <ShortcutRow
        id="quick-switch"
        icon={<Keyboard size={18} />}
        title={p.quickSwitch.settingTitle}
        hint={p.quickSwitch.settingHint(
          acceleratorLabel(quick.keys, isMac),
          isMac ? '⌘K' : 'Ctrl+K',
        )}
        toggle={p.quickSwitch.toggle}
        setting={quick}
        defaultKeys={QUICK_SWITCH_DEFAULT}
        source={api.quickSwitch}
        other={{ ...next, title: p.nextTodo.settingTitle }}
        onToggle={(quickSwitch) => void onPrefs({ quickSwitch })}
        onKeys={(quickSwitchKeys) => void onPrefs({ quickSwitchKeys })}
      />
      <ShortcutRow
        id="next-todo"
        icon={<ListTodo size={18} />}
        title={p.nextTodo.settingTitle}
        hint={p.nextTodo.settingHint(acceleratorLabel(next.keys, isMac))}
        toggle={p.nextTodo.toggle}
        setting={next}
        defaultKeys={NEXT_TODO_DEFAULT}
        source={api.nextTodo}
        other={{ ...quick, title: p.quickSwitch.settingTitle }}
        clashes={nextTodoClashes(next, quick, isMac)}
        onToggle={(nextTodoShortcut) => void onPrefs({ nextTodoShortcut })}
        onKeys={(nextTodoKeys) => void onPrefs({ nextTodoKeys })}
      />
    </>
  );
}

/**
 * One shortcut: on or off, and its keys, recorded by pressing them on the focused 바꾸기 button
 * (leaving it stops recording). Keys the app's other shortcut has are not taken, and say so; one
 * turned off has none (`nextTodoClashes`: turned on again with the same keys, the warning shows).
 */
function ShortcutRow({
  id,
  icon,
  title,
  hint,
  toggle,
  setting,
  defaultKeys,
  source,
  other,
  clashes = false,
  onToggle,
  onKeys,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  hint: string;
  toggle: string;
  setting: ShortcutSetting;
  defaultKeys: string;
  /** Whether the system took the keys. */
  source: Pick<NonNullable<OfficeAPI['nextTodo']>, 'status' | 'onStatus'> | undefined;
  other: ShortcutSetting & { title: string };
  /** Saved with the other shortcut's keys, which hold them: this one does nothing. */
  clashes?: boolean;
  onToggle: (on: boolean) => void;
  onKeys: (keys: string) => void;
}) {
  const { t } = useI18n();
  const q = t.palette.quickSwitch;
  const label = acceleratorLabel(setting.keys, isMac);
  const [recording, setRecording] = useState(false);
  const recorder = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<ShortcutStatus | null>(null);
  /** The keys last asked for were the other shortcut's: not saved. */
  const [refused, setRefused] = useState<string | null>(null);
  // Whether the system took the keys: asked when the setting changes, and told by the app each
  // time the registration changes (the dock shown later, another app holding the keys).
  useEffect(() => {
    let live = true;
    void source
      ?.status()
      .then((s) => live && setStatus(s))
      .catch(() => {});
    const stop = source?.onStatus((s) => live && setStatus(s));
    return () => {
      live = false;
      stop?.();
    };
  }, [source, setting.enabled, setting.keys]);
  // Recording ends when the setting is turned off, or the control is hidden (another tab).
  useEffect(() => {
    if (!setting.enabled) setRecording(false);
  }, [setting.enabled]);
  // The app lets its shortcuts go meanwhile: keys held with the system never reach this page, so
  // pressing the other shortcut's would run it instead of being told apart here.
  useEffect(() => {
    if (!recording) return;
    recorder.current?.focus();
    api.recordingShortcut?.(true);
    return () => api.recordingShortcut?.(false);
  }, [recording]);
  // Said until either shortcut changes.
  useEffect(() => setRefused(null), [setting.enabled, setting.keys, other.enabled, other.keys]);
  const save = (keys: string) => {
    if (other.enabled && sameKeys(keys, other.keys, isMac)) return setRefused(keys);
    setRefused(null);
    if (keys !== setting.keys) onKeys(keys);
  };
  const record = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      setRecording(false);
      return;
    }
    const keys = acceleratorFromKeys(e.nativeEvent, isMac);
    if (!keys) return;
    setRecording(false);
    save(keys);
  };
  const failed = setting.enabled && status?.failed && status.keys === setting.keys;
  const warning = refused
    ? t.palette.shortcutUsed(acceleratorLabel(refused, isMac), other.title)
    : clashes
      ? t.palette.shortcutUsed(label, other.title)
      : failed
        ? q.taken(label)
        : null;
  return (
    <div className="setting-row" data-testid={`${id}-setting`}>
      {icon}
      <div>
        <b>{title}</b>
        <p>{hint}</p>
        <div className="quick-switch-keys">
          <kbd aria-label={q.keysLabel(label)}>{recording ? q.recording : label}</kbd>
          <div className="segmented" role="group" aria-label={title}>
            <button
              ref={recorder}
              type="button"
              aria-pressed={recording}
              disabled={!setting.enabled}
              onClick={() => {
                setRefused(null);
                setRecording((on) => !on);
              }}
              onKeyDown={record}
              onBlur={() => setRecording(false)}
            >
              {q.record}
            </button>
            <button
              type="button"
              disabled={!setting.enabled || setting.keys === defaultKeys}
              onClick={() => save(defaultKeys)}
            >
              {q.reset}
            </button>
          </div>
        </div>
        {recording && (
          <p className="quick-switch-hint">{q.recordHint(isMac ? '⌘·⌃·⌥' : 'Ctrl·Alt')}</p>
        )}
        {warning && (
          <p className="quick-switch-warn" role="alert">
            {warning}
          </p>
        )}
      </div>
      <button
        className={`toggle ${setting.enabled ? 'on' : ''}`}
        role="switch"
        aria-checked={setting.enabled}
        aria-label={toggle}
        onClick={() => onToggle(!setting.enabled)}
      >
        <span />
      </button>
    </div>
  );
}
