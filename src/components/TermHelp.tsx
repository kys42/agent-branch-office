import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Keyboard } from 'lucide-react';
import { isTermHelpKey, shortcutLabel, shortcutsOf } from '../shared/shortcuts';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { isMac } from '../lib/platform';
import { useSharedPrefs } from '../lib/useSharedPrefs';
import { ShortcutHelp } from './ShortcutHelp';

const HELP_KEYS = shortcutsOf('terminal', { mac: isMac }).find((s) => s.id === 'termHelp')!.keys[0];

/**
 * The shortcut help in the terminal manager (#577): the button beside ⚙, and ⌘/ (Ctrl+Shift+/),
 * read before the terminal sees it. `?` alone is typed into the terminal.
 */
export function TermHelp({
  open,
  onOpen,
  blocked,
  notify,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  /** The "+" menu or the launch sheet is up: the key waits, as the window's others do. */
  blocked: boolean;
  notify: (message: string) => void;
}) {
  const { t } = useI18n();
  const toggle = useRef(() => {});
  toggle.current = () => {
    if (!blocked) onOpen(!open);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!isTermHelpKey(e, isMac)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) toggle.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  return (
    <>
      <button
        type="button"
        className="mini-shell-btn icon"
        aria-label={t.app.help.title}
        title={`${t.app.help.title} (${shortcutLabel(HELP_KEYS, isMac)})`}
        aria-haspopup="dialog"
        aria-expanded={open}
        // The keyboard stays where it is: closing gives it back there.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onOpen(true)}
      >
        <Keyboard size={13} />
      </button>
      {/* Out of the header, which moves the window when dragged. */}
      {open && createPortal(<Help onClose={() => onOpen(false)} notify={notify} />, document.body)}
    </>
  );
}

function Help({ onClose, notify }: { onClose: () => void; notify: (message: string) => void }) {
  const { prefs } = useSharedPrefs(true, notify, api.termManager?.onPrefs);
  return (
    <ShortcutHelp
      first="terminal"
      prefs={prefs}
      onSettings={(section) => void api.settings?.open(section).catch(() => undefined)}
      onClose={onClose}
    />
  );
}
