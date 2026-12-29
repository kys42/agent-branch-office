import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { QuickSwitchStatus } from '../../shared/types';
import {
  acceleratorFromKeys,
  acceleratorLabel,
  QUICK_SWITCH_DEFAULT,
  quickSwitchSetting,
} from '../../shared/quick-switch';
import { api } from '../../lib/api';
import { isMac } from '../../lib/platform';
import { useI18n } from '../../lib/i18n';
import { useSettings } from './context';
import { Group, Row, SwitchRow } from './rows';

/**
 * The dock's quick switch shortcut (#466) — on or off, and its keys, recorded by pressing them on
 * the focused 바꾸기 button (leaving it stops recording). Desktop only.
 */
export function QuickPage() {
  const { t } = useI18n();
  const q = t.palette.quickSwitch;
  const { prefs, onPrefs } = useSettings();
  const setting = quickSwitchSetting(prefs);
  const label = acceleratorLabel(setting.keys, isMac);
  const [recording, setRecording] = useState(false);
  const recorder = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<QuickSwitchStatus | null>(null);
  // Whether the system took the keys: asked when the setting changes, and told by the app each
  // time the registration changes (the dock shown later, another app holding the keys).
  useEffect(() => {
    let live = true;
    void api.quickSwitch
      ?.status()
      .then((s) => live && setStatus(s))
      .catch(() => {});
    const stop = api.quickSwitch?.onStatus((s) => live && setStatus(s));
    return () => {
      live = false;
      stop?.();
    };
  }, [setting.enabled, setting.keys]);
  useEffect(() => {
    if (!setting.enabled) setRecording(false);
  }, [setting.enabled]);
  useEffect(() => {
    if (recording) recorder.current?.focus();
  }, [recording]);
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
    if (keys !== setting.keys) void onPrefs({ quickSwitchKeys: keys });
  };
  const failed = setting.enabled && status?.failed && status.keys === setting.keys;
  return (
    <>
      <Group note={!setting.enabled && t.settingsMenu.offNote}>
        <SwitchRow
          id="quick-switch"
          checked={setting.enabled}
          onChange={() => void onPrefs({ quickSwitch: !setting.enabled })}
        />
      </Group>
      {setting.enabled && (
        <Group>
          <Row
            id="quick-switch-keys"
            wide
            hint={q.keysHint(isMac ? '⌘K' : 'Ctrl+K')}
            below={
              <>
                {recording && (
                  <p className="quick-switch-hint" role="status">
                    {q.recordHint(isMac ? '⌘·⌃·⌥' : 'Ctrl·Alt')}
                  </p>
                )}
                {failed && (
                  <p className="quick-switch-warn setting-warn" role="alert">
                    {q.taken(label)}
                  </p>
                )}
              </>
            }
          >
            <div className="quick-switch-keys">
              <kbd aria-label={q.keysLabel(label)}>{recording ? q.recording : label}</kbd>
              <div className="segmented" role="group" aria-label={q.settingTitle}>
                <button
                  ref={recorder}
                  type="button"
                  aria-pressed={recording}
                  onClick={() => setRecording((on) => !on)}
                  onKeyDown={record}
                  onBlur={() => setRecording(false)}
                >
                  {q.record}
                </button>
                <button
                  type="button"
                  disabled={setting.keys === QUICK_SWITCH_DEFAULT}
                  onClick={() => void onPrefs({ quickSwitchKeys: QUICK_SWITCH_DEFAULT })}
                >
                  {q.reset}
                </button>
              </div>
            </div>
          </Row>
        </Group>
      )}
    </>
  );
}
