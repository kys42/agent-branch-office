import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useSharedPrefs } from '../lib/useSharedPrefs';
import { BuiltinTerminalOptions } from './BuiltinTerminalOptions';

/**
 * The terminal manager's ⚙ panel (#535): the built-in terminal's options, changed in place.
 * The same rows, values and save as Settings › 내장 터미널 (`BuiltinTerminalOptions`, the shared
 * preferences); this only places them under the manager's header. Esc, ✕ or a press outside
 * close it.
 */
export function TermManagerSettings({
  onClose,
  notify,
}: {
  onClose: () => void;
  notify: (message: string) => void;
}) {
  const { t } = useI18n();
  const s = t.shell.manager;
  const { prefs, save } = useSharedPrefs(true, notify, api.termManager?.onPrefs);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    panel.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    const press = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || panel.current?.contains(e.target)) return;
      // Its own ⚙ toggles it (that click closes it).
      if (e.target instanceof Element && e.target.closest('[data-term-settings-toggle]')) return;
      close.current();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', press, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', press, true);
    };
  }, []);
  return (
    <div
      ref={panel}
      className="term-manager-settings"
      role="dialog"
      aria-label={s.settings}
      tabIndex={-1}
    >
      <header>
        <b>{s.settings}</b>
        <button
          type="button"
          className="mini-shell-btn icon"
          aria-label={t.app.close}
          title={t.app.close}
          onClick={onClose}
        >
          <X size={12} />
        </button>
      </header>
      {!prefs ? (
        <p className="term-manager-settings-note" role="status">
          {s.settingsLoading}
        </p>
      ) : (
        <>
          {prefs.builtinTerminal !== true && (
            <p className="term-manager-settings-note">{s.settingsOff}</p>
          )}
          <BuiltinTerminalOptions prefs={prefs} onPrefs={save} />
        </>
      )}
      {api.settings && (
        <button
          type="button"
          className="term-manager-settings-all"
          onClick={() => void api.settings?.open('builtin').catch(() => undefined)}
        >
          {s.settingsAll}
        </button>
      )}
    </div>
  );
}
