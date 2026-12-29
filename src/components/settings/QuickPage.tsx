import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { OfficeAPI, ShortcutStatus } from '../../shared/types';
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
} from '../../shared/quick-switch';
import { api } from '../../lib/api';
import { isMac } from '../../lib/platform';
import { useI18n } from '../../lib/i18n';
import { useSettings } from './context';
import { Group, Row, SwitchRow } from './rows';

/**
 * The app's global shortcuts, desktop only: the dock's quick switch (#466) and next to-do (#574),
 * each on or off with its own keys. The two never share the same keys.
 */
export function QuickPage() {
  const { t } = useI18n();
  const items = t.settingsMenu.items;
  const { prefs, onPrefs } = useSettings();
  const quick = quickSwitchSetting(prefs);
  const next = nextTodoSetting(prefs);
  return (
    <>
      <Shortcut
        id="quick-switch"
        hint={t.palette.quickSwitch.keysHint(isMac ? '⌘K' : 'Ctrl+K')}
        setting={quick}
        defaultKeys={QUICK_SWITCH_DEFAULT}
        source={api.quickSwitch}
        other={{ ...next, title: items['next-todo-keys'].label }}
        onToggle={(quickSwitch) => void onPrefs({ quickSwitch })}
        onKeys={(quickSwitchKeys) => void onPrefs({ quickSwitchKeys })}
      />
      <Shortcut
        id="next-todo"
        setting={next}
        defaultKeys={NEXT_TODO_DEFAULT}
        source={api.nextTodo}
        other={{ ...quick, title: items['quick-switch-keys'].label }}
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
function Shortcut({
  id,
  hint,
  setting,
  defaultKeys,
  source,
  other,
  clashes = false,
  onToggle,
  onKeys,
}: {
  id: 'quick-switch' | 'next-todo';
  /** In place of the catalog's line for the keys. */
  hint?: string;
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
    <Group note={!setting.enabled && t.settingsMenu.offNote}>
      <SwitchRow id={id} checked={setting.enabled} onChange={() => onToggle(!setting.enabled)} />
      <Row
        id={`${id}-keys`}
        wide
        hint={hint}
        below={
          <>
            {recording && (
              <p className="quick-switch-hint" role="status">
                {q.recordHint(isMac ? '⌘·⌃·⌥' : 'Ctrl·Alt')}
              </p>
            )}
            {warning && (
              <p className="quick-switch-warn setting-warn" role="alert">
                {warning}
              </p>
            )}
          </>
        }
      >
        <div className="quick-switch-keys">
          <kbd aria-label={q.keysLabel(label)}>{recording ? q.recording : label}</kbd>
          <div
            className="segmented"
            role="group"
            aria-label={t.settingsMenu.items[`${id}-keys`].label}
          >
            <button
              ref={recorder}
              type="button"
              aria-pressed={recording}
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
              disabled={setting.keys === defaultKeys}
              onClick={() => save(defaultKeys)}
            >
              {q.reset}
            </button>
          </div>
        </div>
      </Row>
    </Group>
  );
}
