import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { onReached } from './reached';
import { useLaunchSupport } from './useLaunchSupport';
import { buildOfficeModel } from '../shared/office-model';
import { isRemoteId } from '../shared/federation';
import {
  addItems,
  addMenuKey,
  agentEntry,
  groupShellFolder,
  type TermAddOptions,
  type TermAddScope,
  type TermAgentEntry,
} from '../shared/term-add';
import { m } from '../shared/i18n';
import type { TermGroup } from '../shared/term-list';
import type { OfficeZone, Preferences, Session } from '../shared/types';

/** What the office answered for one opening of the menu (an agent session's projects). */
interface OfficeAnswer {
  zones: Record<OfficeZone, Session[]> | null;
  /** The settings the launch sheet reads (its Claude profiles). */
  prefs?: Preferences;
  officeHidden: boolean;
  /** The office could not be read: said on the agent item only. */
  failed: boolean;
}

/**
 * The terminal manager's "+" (#496): which menu is open and from where, what main and the office
 * answered for it, the launch sheet it opened, and an empty terminal under way. Every decision
 * is src/shared/term-add.ts's (the menu's items, the sheet's folders) or main's (the folders a
 * shell may open in, refusals); the manager only draws this. ⌘N opens the header's menu.
 * While the menu or the sheet is up (`overlay`) the manager's own keys and its terminal's
 * autofocus wait; closing gives the keyboard back to what had it before (the terminal, a row).
 */
export function useTermAdd({
  hidden,
  groups,
  notify,
  created,
}: {
  hidden: boolean;
  groups: TermGroup[];
  notify: (message: string) => void;
  /** A new empty terminal started: its session id (chosen in the manager). */
  created: (session: string) => void;
}) {
  const service = api.termManager;
  const support = useLaunchSupport();
  const [menu, setMenu] = useState<{
    scope: TermAddScope;
    anchor: HTMLElement | null;
    /** This opening: an answer for an earlier one is never shown. */
    ticket: number;
  } | null>(null);
  // Each item waits for its own answer only: main's for an empty terminal, the office's for an
  // agent session.
  const [main, setMain] = useState<{ ticket: number; options: TermAddOptions | null } | null>(null);
  const [office, setOffice] = useState<(OfficeAnswer & { ticket: number }) | null>(null);
  const [sheet, setSheet] = useState<TermAgentEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const headerButton = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const ticket = useRef(0);
  /** What had the keyboard before the menu opened (the terminal, after ⌘N): given back on close. */
  const returnTo = useRef<HTMLElement | null>(null);
  const order = useMemo(() => groups.map((g) => g.key), [groups]);
  const launchable = !!support?.supported && !!api.launch && !!api.launchOptions;
  // Only this opening's answers count: a reopened menu waits for its own, never shows the last.
  const mainNow = menu && main?.ticket === menu.ticket ? main : null;
  const officeNow = menu && office?.ticket === menu.ticket ? office : null;

  const giveBack = useCallback((fallback: HTMLElement | null | undefined) => {
    const to = returnTo.current;
    returnTo.current = null;
    const target = to && to.isConnected && to !== document.body ? to : fallback;
    target?.focus();
  }, []);

  const menuRef = useRef(menu);
  menuRef.current = menu;
  const close = useCallback(
    (refocus: boolean) => {
      ticket.current++;
      const was = menuRef.current;
      setMenu(null);
      if (refocus) giveBack(was?.anchor);
    },
    [giveBack],
  );

  const open = useCallback(
    (scope: TermAddScope, anchor: HTMLElement | null) => {
      const mine = ++ticket.current;
      const active = document.activeElement;
      // The "+" itself is no place to go back to after ⌘N (it only had the keyboard if clicked).
      if (!menuRef.current) returnTo.current = active instanceof HTMLElement ? active : null;
      setMenu({ scope, anchor, ticket: mine });
      // Main's answer for an empty terminal, and the office's projects for an agent session
      // (nothing of it read while screen content is hidden).
      void (service?.adds?.() ?? Promise.resolve(null))
        .catch((e: Error): TermAddOptions => ({ refusal: e.message, folders: [] }))
        .then((options) => {
          if (mine === ticket.current) setMain({ ticket: mine, options });
        });
      if (hidden) {
        setOffice({ ticket: mine, zones: null, officeHidden: true, failed: false });
        return;
      }
      void api.snapshot().then(
        (snapshot) => {
          if (mine !== ticket.current) return;
          setOffice({
            ticket: mine,
            officeHidden: !!snapshot?.preferences?.privacy,
            prefs: snapshot?.preferences,
            zones: snapshot?.sessions ? buildOfficeModel(snapshot).zones : null,
            failed: false,
          });
        },
        () => {
          if (mine === ticket.current)
            setOffice({ ticket: mine, zones: null, officeHidden: false, failed: true });
        },
      );
    },
    [service, hidden],
  );

  const toggle = useCallback(
    (scope: TermAddScope, anchor: HTMLElement | null) => {
      const now = menuRef.current;
      const same =
        now &&
        now.scope.at === scope.at &&
        (scope.at === 'header' || (now.scope.at === 'group' && now.scope.key === scope.key));
      if (same) close(true);
      else open(scope, anchor);
    },
    [open, close],
  );

  const scope: TermAddScope = menu?.scope ?? { at: 'header' };
  const officeHidden = !!officeNow?.officeHidden;
  const entry = useMemo(
    () =>
      menu && officeNow && !officeHidden ? agentEntry(officeNow.zones, menu.scope, order) : null,
    [menu, officeNow, order, officeHidden],
  );
  const options = mainNow?.options ?? null;
  const items = addItems({
    hidden: hidden || officeHidden,
    launchable,
    entry,
    scope,
    options,
    loading: { agent: !!menu && !officeNow, shell: !!menu && !mainNow },
    officeFailed: !!officeNow?.failed,
  });

  const agent = useCallback(() => {
    if (!entry || !items.agent.available) return;
    ticket.current++;
    setMenu(null);
    setSheet(entry);
  }, [entry, items.agent.available]);

  const closeSheet = useCallback(() => {
    setSheet(null);
    // After the dialog's own focus handling, which goes back to the menu item that is gone.
    requestAnimationFrame(() => giveBack(headerButton.current));
  }, [giveBack]);

  const shell = useCallback(
    (cwd: string | null) => {
      const folder = cwd ?? (scope.at === 'group' ? groupShellFolder(scope.cwds) : null);
      if (!folder || !service?.shell || busy || !items.shell.available) return;
      close(true);
      setBusy(true);
      notify(m().shell.managerAdd.opening);
      void service
        .shell(folder)
        .then((session) => {
          notify('');
          created(session);
        })
        .catch((e: Error) => notify(e.message))
        .finally(() => setBusy(false));
    },
    [scope, service, busy, items.shell.available, close, notify, created],
  );

  /**
   * The sheet's "bring back to the office" for a lounge or archive conversation it resumes, as
   * the office does it (main lets this window make just that call). True once stored.
   */
  const onReturn = useCallback(
    async (id: string) => {
      try {
        await api.returnToOffice(id);
        notify(m().app.toast.returned);
        return true;
      } catch (e) {
        notify((e as Error).message);
        return false;
      }
    },
    [notify],
  );

  // A successful "go there" from the sheet reads that colleague's results, as in the office
  // (this window has no office core of its own to hear `reached`).
  useEffect(
    () =>
      onReached((id) => {
        if (isRemoteId(id)) return;
        void api.readReplies(id, Date.now()).catch(() => undefined);
      }),
    [],
  );

  // Hiding screen content closes the menu and the sheet: no folder or name stays on screen.
  useEffect(() => {
    if (!hidden) return;
    close(false);
    setSheet(null);
  }, [hidden, close]);

  // ⌘N: the header's menu (again: closes it), even from the terminal. Not while the sheet is up.
  const sheetOpen = !!sheet;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!addMenuKey(e) || sheetOpen) return;
      e.preventDefault();
      e.stopPropagation();
      // Like the "+" buttons: nothing while an empty terminal is being opened.
      if (busyRef.current) return;
      headerButton.current?.scrollIntoView({ block: 'nearest' });
      toggle({ at: 'header' }, headerButton.current);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [toggle, sheetOpen]);

  return {
    menu,
    options,
    items,
    sheet,
    busy,
    headerButton,
    /** The office's settings from this opening (the launch sheet's Claude profiles). */
    prefs: office?.prefs,
    /** The menu or the sheet is up: the manager's keys and terminal autofocus wait. */
    overlay: !!menu || !!sheet,
    toggle,
    close,
    agent,
    shell,
    onReturn,
    closeSheet,
    /** A group's scope: its project, and its rows' folders (its newest first). */
    groupScope: (group: TermGroup): TermAddScope => ({
      at: 'group',
      key: group.key,
      cwds: [...new Set(group.rows.map((r) => r.cwd).filter(Boolean))],
    }),
  };
}
