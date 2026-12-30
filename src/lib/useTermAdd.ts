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
import { newestRunning, type TermGroup } from '../shared/term-list';
import type { LaunchResult } from '../shared/launch';
import type { OfficeZone, Session } from '../shared/types';

/** What the office answered for one opening of the menu (an agent session's projects). */
interface OfficeAnswer {
  zones: Record<OfficeZone, Session[]> | null;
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
 * Not when a new session was asked for, an empty terminal or an agent's from the sheet (#573):
 * the person types on for the new one, so until it shows the keyboard waits where no session has
 * it (`aside`).
 */
export function useTermAdd({
  hidden,
  groups,
  notify,
  created,
  ask,
  aside,
  arrive,
  takes,
  blocked = false,
}: {
  hidden: boolean;
  groups: TermGroup[];
  notify: (message: string) => void;
  /** A new session started here: its id (chosen in the manager). */
  created: (session: string) => void;
  /** A new session was asked for; what it returns says main answered (`TermAsked.ask`). */
  ask: () => () => void;
  /** An empty terminal was asked for: where the keyboard waits for it. */
  aside: () => HTMLElement | null;
  /**
   * The sheet closed after a start here: the keyboard goes to the new session (none while it is
   * not answered) if it shows already, else waits for it.
   */
  arrive: (session?: string) => void;
  /** Whether this may have the keyboard back: not a terminal while another session is on its way. */
  takes: (el: HTMLElement) => boolean;
  /** The shortcut help is over the window: ⌘N waits. */
  blocked?: boolean;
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
  /** An empty terminal that did not open: where the keyboard waits, and the "+" it came from. */
  const unopened = useRef<{ waiting: HTMLElement | null; from?: HTMLElement | null } | null>(null);
  const order = useMemo(() => groups.map((g) => g.key), [groups]);
  const launchable = !!support?.supported && !!api.launch && !!api.launchOptions;
  // Only this opening's answers count: a reopened menu waits for its own, never shows the last.
  const mainNow = menu && main?.ticket === menu.ticket ? main : null;
  const officeNow = menu && office?.ticket === menu.ticket ? office : null;

  const giveBack = useCallback(
    (fallback: HTMLElement | null | undefined) => {
      const to = returnTo.current;
      returnTo.current = null;
      if (!to || !to.isConnected || to === document.body) return fallback?.focus();
      if (takes(to)) to.focus();
      else aside()?.focus({ preventScroll: true });
    },
    [takes, aside],
  );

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

  /** The start asked for in the sheet that is up, unless it failed; its session once there. */
  const started = useRef<{ session?: string } | null>(null);
  const agent = useCallback(() => {
    if (!entry || !items.agent.available) return;
    ticket.current++;
    started.current = null;
    setMenu(null);
    setSheet(entry);
  }, [entry, items.agent.available]);
  // Each start ends its own waiting only: its answer may come after its sheet was closed, with
  // another one started from the next sheet.
  const starting = useCallback(() => {
    const start: { session?: string } = {};
    started.current = start;
    const answered = ask();
    return (answer?: LaunchResult) => {
      answered();
      if (answer?.state !== 'launched') {
        if (started.current === start) started.current = null;
      } else if (answer.session) {
        start.session = answer.session;
        created(answer.session);
      }
    };
  }, [ask, created]);

  const closeSheet = useCallback(() => {
    setSheet(null);
    const start = started.current;
    started.current = null;
    // After the dialog's own focus handling, which goes back to the menu item that is gone.
    requestAnimationFrame(() => {
      if (!start) return giveBack(headerButton.current);
      returnTo.current = null;
      arrive(start.session);
    });
  }, [giveBack, arrive]);

  const shell = useCallback(
    (cwd: string | null) => {
      const folder = cwd ?? (scope.at === 'group' ? groupShellFolder(scope.cwds) : null);
      if (!folder || !service?.shell || busy || !items.shell.available) return;
      const from = menuRef.current?.anchor;
      returnTo.current = null;
      close(false);
      const waiting = aside();
      waiting?.focus({ preventScroll: true });
      setBusy(true);
      const answered = ask();
      notify(m().shell.managerAdd.opening);
      void service
        .shell(folder)
        .then((session) => {
          notify('');
          created(session);
        })
        .catch((e: Error) => {
          notify(e.message);
          unopened.current = { waiting, from };
        })
        .finally(() => {
          answered();
          setBusy(false);
        });
    },
    [scope, service, busy, items.shell.available, close, notify, created, ask, aside],
  );
  // It did not open: back to the "+" it was asked from, once that can have the keyboard again,
  // unless the person took it elsewhere. Never to a terminal: they may still be typing.
  useEffect(() => {
    if (busy || !unopened.current) return;
    const { waiting, from } = unopened.current;
    unopened.current = null;
    if (waiting && document.activeElement === waiting) from?.focus();
  }, [busy]);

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
      // Like the "+" buttons: nothing while an empty terminal is being opened, nor behind the help.
      if (busyRef.current || blocked) return;
      headerButton.current?.scrollIntoView({ block: 'nearest' });
      toggle({ at: 'header' }, headerButton.current);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [toggle, sheetOpen, blocked]);

  return {
    menu,
    options,
    items,
    sheet,
    busy,
    headerButton,
    /** The menu or the sheet is up: the manager's keys and terminal autofocus wait. */
    overlay: !!menu || !!sheet,
    toggle,
    close,
    agent,
    shell,
    onReturn,
    /** The sheet's `onStarting`. */
    starting,
    closeSheet,
    /** A group's scope: its project, and its rows' folders (its newest running session's first). */
    groupScope: (group: TermGroup): TermAddScope => ({
      at: 'group',
      key: group.key,
      cwds: [
        ...new Set([...newestRunning(group.rows), ...group.rows].map((r) => r.cwd).filter(Boolean)),
      ],
    }),
  };
}
