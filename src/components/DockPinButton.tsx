import { Pin } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { DockPinControls } from '../lib/useDockPin';

/**
 * The dock's pin: keep it on screen beside the big office. The same switch in the dock's tools and
 * next to the big office's way back; each says what a press changes from where it is. Off the pin
 * leans, on it stands filled in — unlike a colleague's pin, always upright, whose words are 고정.
 */
export function DockPinButton({
  pin,
  size = 14,
  office = false,
}: {
  pin?: DockPinControls;
  size?: number;
  /** In the big office (the dock draws its own tips). */
  office?: boolean;
}) {
  const { t } = useI18n();
  if (!pin) return null;
  const words = t.dock.stay[office ? 'office' : 'dock'];
  const tip = pin.on ? words.on : words.off;
  return (
    <button
      type="button"
      className={`${office ? 'office-return-pin' : 'icon-btn'} dock-pin-button ${pin.on ? 'is-on' : ''}`}
      aria-label={t.dock.stay.label}
      aria-pressed={pin.on}
      {...(office ? { title: tip } : { 'data-tip': tip })}
      onClick={pin.toggle}
    >
      <Pin size={size} />
    </button>
  );
}
