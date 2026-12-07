import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { useLaunchSupport } from './useLaunchSupport';
import { buildOfficeModel } from '../shared/office-model';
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
import type { OfficeZone, Session } from '../shared/types';

/**
 * The terminal manager's "+" (#496): which menu is open and from where, what main and the office
 * answered for it, the launch sheet it opened, and an empty terminal under way. Every decision
 * is src/shared/term-add.ts's (the menu's items, the sheet's folders) or main's (the folders a
 * shell may open in, refusals); the manager only draws this. ⌘N opens the header's menu.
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
  const [menu, setMenu] = useState<{ scope: TermAddScope; anchor: HTMLElement | null } | null>(
    null,
  );
  const [options, setOptions] = useState<TermAddOptions | null>(null);
  const [zones, setZones] = useState<Record<OfficeZone, Session[]> | null>(null);
  const [officeHidden, setOfficeHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sheet, setSheet] = useState<TermAgentEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const headerButton = useRef<HTMLButtonElement>(null);
  /** Bumped by every open and close: a slower answer for an earlier menu is dropped. */
  const ticket = useRef(0);
  const order = useMemo(() => groups.map((g) => g.key), [groups]);
  const launchable = !!support?.supported && !!api.launch && !!api.launchOptions;

  const menuRef = useRef(menu);
  menuRef.current = menu;
  const close = useCallback((refocus: boolean) => {
    ticket.current++;
    if (refocus) menuRef.current?.anchor?.focus();
    setMenu(null);
  }, []);

  const open = useCallback(
    (scope: TermAddScope, anchor: HTMLElement | null) => {
      const mine = ++ticket.current;
      setMenu({ scope, anchor });
      setLoading(true);
      // Main's answer for an empty terminal, and the office's projects for an agent session
      // (nothing of it read while screen content is hidden).
      const adds = (service?.adds?.() ?? Promise.resolve(null)).catch(
        (e: Error): TermAddOptions => ({ refusal: e.message, folders: [] }),
      );
      const office = hidden
        ? Promise.resolve(null)
        : api.snapshot().then(
            (snapshot) => snapshot,
            () => null,
          );
      void Promise.all([adds, office]).then(([answer, snapshot]) => {
        if (mine !== ticket.current) return;
        setOptions(answer);
        setOfficeHidden(!!snapshot?.preferences?.privacy);
        setZones(snapshot?.sessions ? buildOfficeModel(snapshot).zones : null);
        setLoading(false);
      });
    },
    [service, hidden],
  );

  const toggle = useCallback(
    (scope: TermAddScope, anchor: HTMLElement | null) => {
      const same =
        menu &&
        menu.scope.at === scope.at &&
        (scope.at === 'header' || (menu.scope.at === 'group' && menu.scope.key === scope.key));
      if (same) close(false);
      else open(scope, anchor);
    },
    [menu, open, close],
  );

  const scope: TermAddScope = menu?.scope ?? { at: 'header' };
  const entry = useMemo(
    () => (menu && !officeHidden ? agentEntry(zones, menu.scope, order) : null),
    [menu, zones, order, officeHidden],
  );
  const items = addItems({
    hidden: hidden || officeHidden,
    launchable,
    entry,
    scope,
    options,
    loading,
  });

  const agent = useCallback(() => {
    if (!entry || !items.agent.available) return;
    close(false);
    setSheet(entry);
  }, [entry, items.agent.available, close]);

  const shell = useCallback(
    (cwd: string | null) => {
      const folder = cwd ?? (scope.at === 'group' ? groupShellFolder(scope.cwds, options) : null);
      if (!folder || !service?.shell || busy) return;
      close(false);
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
    [scope, options, service, busy, close, notify, created],
  );

  // Hiding screen content closes the menu and the sheet: no folder or name stays on screen.
  useEffect(() => {
    if (!hidden) return;
    close(false);
    setSheet(null);
  }, [hidden, close]);

  // ⌘N: the header's menu (again: closes it). Not while the launch sheet is up.
  const sheetOpen = !!sheet;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!addMenuKey(e) || sheetOpen) return;
      e.preventDefault();
      e.stopPropagation();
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
    toggle,
    close,
    agent,
    shell,
    closeSheet: useCallback(() => setSheet(null), []),
    /** A group's scope: its project, and its rows' folders (its newest first). */
    groupScope: (group: TermGroup): TermAddScope => ({
      at: 'group',
      key: group.key,
      cwds: [...new Set(group.rows.map((r) => r.cwd).filter(Boolean))],
    }),
  };
}
