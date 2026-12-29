import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import type { TermAddItem } from '../shared/term-add';

/**
 * A menu of the terminal manager, by the button it was opened from: the "+" (TermAddMenu) and a
 * project's "⋯" (TermProjectMenu). Arrow keys, Home and End move in it; Escape, a press outside,
 * the keyboard leaving it, or a choice closes it.
 */
export function TermMenu({
  anchor,
  label,
  step = '',
  ready,
  onBack,
  onClose,
  children,
}: {
  /** The button it was opened from: placed below it, focus given back on close. */
  anchor: HTMLElement | null;
  label: string;
  /** Which of its lists is up: another one starts at its first item. */
  step?: string;
  /** Changes with what its items say (their size, whether they can be chosen). */
  ready: string;
  /** Escape goes a list back instead of closing it. */
  onBack?: () => void;
  onClose: (refocus: boolean) => void;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    // A button scrolled out of the list (⌘N) is brought into view first; the menu stays on screen.
    let r = anchor?.getBoundingClientRect();
    if (anchor && r && (r.top < 0 || r.bottom > window.innerHeight)) {
      anchor.scrollIntoView({ block: 'nearest' });
      r = anchor.getBoundingClientRect();
    }
    const width = menu.current?.offsetWidth ?? 240;
    const height = menu.current?.offsetHeight ?? 120;
    const left = Math.max(4, Math.min((r?.left ?? 8) - 2, window.innerWidth - width - 4));
    const below = (r?.bottom ?? 8) + 4;
    const above = (r?.top ?? 8) - height - 4;
    const wanted = below + height > window.innerHeight - 4 && above >= 4 ? above : below;
    const top = Math.max(4, Math.min(wanted, window.innerHeight - height - 4));
    setAt({ left, top });
  }, [anchor, step, ready]);

  // The first item that can be chosen takes the focus (each step; once placed, since a hidden
  // menu cannot take it), unless the person already moved to one that can.
  const placed = !!at;
  const stepRef = useRef(step);
  useEffect(() => {
    if (!placed) return;
    const moved = stepRef.current !== step;
    stepRef.current = step;
    const on = document.activeElement;
    if (
      !moved &&
      on instanceof HTMLElement &&
      menu.current?.contains(on) &&
      on.getAttribute('aria-disabled') !== 'true'
    )
      return;
    const first =
      menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ??
      menu.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
  }, [step, ready, placed]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && (menu.current?.contains(target) || anchor?.contains(target))) return;
      onClose(false);
    };
    const away = () => onClose(false);
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('blur', away);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('blur', away);
    };
  }, [anchor, onClose]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (onBack) onBack();
      else onClose(true);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    if (!all.length) return;
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? all.length - 1
          : (i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
    all[next].focus();
  };

  return createPortal(
    <div
      ref={menu}
      className="term-add-menu"
      role="menu"
      aria-label={label}
      style={at ? { left: at.left, top: at.top } : { visibility: 'hidden' }}
      onKeyDown={onKey}
      onBlur={(e) => {
        // The keyboard went elsewhere (Tab, a click into the terminal): the menu closes, so its
        // keys never stay waiting behind it. A choice that only replaces the items keeps it.
        const to = e.relatedTarget as Node | null;
        if (to && !menu.current?.contains(to) && !anchor?.contains(to)) onClose(false);
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** One of its items: off with the reason under it, never just gone. */
export function TermMenuItem({
  id,
  icon: Icon,
  label,
  state,
  title,
  onChoose,
}: {
  id: string;
  icon: LucideIcon;
  label: string;
  state: TermAddItem;
  title?: string;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className="term-add-item"
      data-add={id}
      aria-disabled={state.available ? undefined : 'true'}
      title={state.available ? title : state.reason}
      onClick={() => state.available && onChoose()}
    >
      <Icon size={13} aria-hidden />
      <span className="term-add-label">
        <span>{label}</span>
        {!state.available && state.reason && <small>{state.reason}</small>}
      </span>
    </button>
  );
}
