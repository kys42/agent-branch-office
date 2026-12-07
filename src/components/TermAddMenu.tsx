import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, Folder, Home, SquareTerminal, Sparkles } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import {
  folderLabel,
  type TermAddItem,
  type TermAddOptions,
  type TermAddScope,
} from '../shared/term-add';

/**
 * The terminal manager's "+" menu (#496): 새 에이전트 세션… and 빈 터미널, each with whether it can
 * be chosen and why not (TermManager decides through src/shared/term-add.ts). The header's
 * 빈 터미널 then lists the folders main offers. Only draws; Escape, a click outside or a choice
 * closes it.
 */
export function TermAddMenu({
  scope,
  anchor,
  items,
  options,
  onAgent,
  onShell,
  onClose,
}: {
  scope: TermAddScope;
  /** The "+" it was opened from: placed below it, focus given back on close. */
  anchor: HTMLElement | null;
  items: { agent: TermAddItem; shell: TermAddItem };
  options: TermAddOptions | null;
  onAgent: () => void;
  /** The header's: a folder chosen from the list; a group's: its own (null). */
  onShell: (cwd: string | null) => void;
  onClose: (refocus: boolean) => void;
}) {
  const { t } = useI18n();
  const a = t.shell.managerAdd;
  const menu = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<'menu' | 'folders'>('menu');
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    // A "+" scrolled out of the list (⌘N) is brought into view first; the menu stays on screen.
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
  }, [anchor, step, options]);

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
  }, [step, items.agent.available, items.shell.available, options, placed]);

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
      if (step === 'folders') setStep('menu');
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

  const item = (
    key: string,
    icon: typeof Folder,
    label: string,
    state: TermAddItem,
    title: string,
    run: () => void,
  ) => {
    const Icon = icon;
    return (
      <button
        key={key}
        type="button"
        role="menuitem"
        className="term-add-item"
        data-add={key}
        aria-disabled={state.available ? undefined : 'true'}
        title={state.available ? title : state.reason}
        onClick={() => state.available && run()}
      >
        <Icon size={13} aria-hidden />
        <span className="term-add-label">
          <span>{label}</span>
          {!state.available && state.reason && <small>{state.reason}</small>}
        </span>
      </button>
    );
  };

  const home = options?.home;
  return createPortal(
    <div
      ref={menu}
      className="term-add-menu"
      role="menu"
      aria-label={step === 'folders' ? a.folders : a.menu}
      style={at ? { left: at.left, top: at.top } : { visibility: 'hidden' }}
      onKeyDown={onKey}
      onBlur={(e) => {
        // The keyboard went elsewhere (Tab, a click into the terminal): the menu closes, so its
        // keys never stay waiting behind it. A choice that only replaces the items keeps it.
        const to = e.relatedTarget as Node | null;
        if (to && !menu.current?.contains(to) && !anchor?.contains(to)) onClose(false);
      }}
    >
      {step === 'menu' ? (
        <>
          {item('agent', Sparkles, a.agent, items.agent, a.agentTitle, onAgent)}
          {item('shell', SquareTerminal, a.shell, items.shell, a.shellTitle, () =>
            scope.at === 'header' ? setStep('folders') : onShell(null),
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            role="menuitem"
            className="term-add-item term-add-back"
            onClick={() => setStep('menu')}
          >
            <ChevronLeft size={13} aria-hidden />
            <span className="term-add-label">
              <span>{a.folders}</span>
            </span>
          </button>
          {(options?.folders ?? []).map((cwd) =>
            item(
              cwd,
              cwd === home ? Home : Folder,
              folderLabel(cwd, home),
              { available: true, reason: '' },
              cwd,
              () => onShell(cwd),
            ),
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
