import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { MoreHorizontal } from 'lucide-react';

/** A menu's enabled items, for the arrow keys. */
export const menuItems = (box: HTMLElement | null) =>
  [...(box?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].filter(
    (b) => !b.disabled,
  );

/** Arrows, Home and End move between a menu's items; true when the key moved the focus. */
export function moveInMenu(e: KeyboardEvent<HTMLElement>, list: HTMLButtonElement[]) {
  const at = list.indexOf(document.activeElement as HTMLButtonElement);
  const to =
    e.key === 'ArrowDown'
      ? (at + 1) % list.length
      : e.key === 'ArrowUp'
        ? (at - 1 + list.length) % list.length
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? list.length - 1
            : -1;
  if (to < 0 || !list.length) return false;
  e.preventDefault();
  list[to].focus();
  return true;
}

/**
 * The card's menu button: actions that used to take a whole row (hand-off, jump, reveal,
 * archive…) in a small menu. Opening it focuses the first item; arrows, Home and End move;
 * Esc, Tab, a click outside or choosing an item closes it (Esc never also closes the card), and
 * focus comes back to the button (or `returnFocus`, the card's chat box) unless the chosen action
 * takes it somewhere. A menu with a search (`data-menu-start`) opens on it. The list stays inside
 * the window: past its bottom edge it scrolls.
 */
export function CardMenu({
  label,
  children,
  returnFocus,
  className,
}: {
  label: string;
  children: (close: () => void) => ReactNode;
  /** Where the keys go back to once it closes: the card's chat box, else the button. */
  returnFocus?: () => HTMLElement | null | undefined;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = () => menuItems(box.current);
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) (returnFocus?.() ?? trigger.current)?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    const fit = () => {
      el.style.maxHeight = `${Math.max(160, window.innerHeight - el.getBoundingClientRect().top - 8)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    (box.current?.querySelector<HTMLElement>('[data-menu-start]') ?? items()[0])?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') setOpen(false);
    moveInMenu(e, items());
  };
  return (
    <div className="card-menu" ref={box}>
      <button
        ref={trigger}
        className="icon-btn"
        aria-label={label}
        data-tip={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div
          ref={list}
          className={`card-menu-list${className ? ` ${className}` : ''}`}
          role="menu"
          aria-label={label}
          onKeyDown={move}
        >
          {children(() => close())}
        </div>
      )}
    </div>
  );
}
