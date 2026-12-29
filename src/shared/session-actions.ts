import type { Messages } from './i18n';
import type { Session, TerminalTarget } from './types';
import type { CardTab } from './card-handoff';
import { cardOwnWindow, cardWindowToggle, nextCardPin, type CardPin } from './card-windows';
import type { RenameBlock } from './session-rename';
import {
  antigravityReadOnly,
  copiesWhileRunning,
  forksConversation,
  runsInTerminal,
} from './antigravity';
import { paletteNorm } from './palette';
import { focusLocation, focusName } from './terminal-target';
import { projectVeilIds, veilToggle, waitingAmong, type OfficeModel } from './office-model';
import { projectKey } from './office';

/**
 * Everything the person can do with one colleague's session, in one list: the card draws its own
 * buttons, tabs and action row from it (marked `onCard`) and its menu lists the rest, and the
 * other views — the desk's hover tools, the big office's list and roster rows — ask the same
 * rules for the few they show. Whether an
 * action applies (the agent, a read-only Antigravity app conversation, a remote office's
 * colleague, the screen hidden, the demo, the browser) is decided here, never in a view: an
 * action that never applies is left out, one that cannot run now is listed off with its reason.
 */
export type SessionActionGroup = 'go' | 'tidy' | 'name' | 'copy' | 'window' | 'end';
export const SESSION_ACTION_GROUPS: readonly SessionActionGroup[] = [
  'go',
  'tidy',
  'name',
  'copy',
  'window',
  'end',
];

export type SessionActionId =
  | 'resume'
  | 'wake'
  | 'jump'
  | 'shell'
  | 'continue'
  | 'fork'
  | 'expand'
  | 'brief'
  | 'tab-history'
  | 'tab-overview'
  | 'tab-notes'
  | 'tab-outputs'
  | 'reveal'
  | 'veil'
  | 'veil-project'
  | 'pin'
  | 'return'
  | 'archive'
  | 'zone'
  | 'rename'
  | 'retitle'
  | 'pet'
  | 'desk'
  | 'handoff'
  | 'copy-resume'
  | 'copy-path'
  | 'card-position'
  | 'card-pin'
  | 'card-window'
  | 'end';

export interface SessionAction {
  id: SessionActionId;
  group: SessionActionGroup;
  label: string;
  /** Why it cannot run now, said under it; absent: it can. */
  off?: string;
  /** A toggle that is on now (pinned, hidden, the brief open…). */
  on?: boolean;
  /** Ends something: drawn apart; its own confirmation still asks. */
  danger?: boolean;
  /** Said under it while it can run (e.g. who else hiding the project takes). */
  note?: string;
  /** More words it is found by (the label and group are searched too). */
  keywords: string;
  /**
   * Where the card shows it already — its header, its tabs, its action row — drawn from this very
   * entry: its menu leaves it out while that place is in sight (#554, `cardMenuActions`).
   */
  onCard?: CardPlace;
}

/** The card's own places for actions: the header's buttons, the tabs, the action row. */
export type CardPlace = 'head' | 'tabs' | 'row';

/**
 * How the card's main button continues a conversation, per agent and place: Codex's desktop app
 * opens it there; a terminal found running is brought forward; a tab resting in a sleeping Orca
 * workspace brings Orca forward; nothing to go to opens the launch sheet where one can start
 * here; else the resume command is copied.
 */
export type ResumeKind = 'codex-app' | 'jump' | 'orca' | 'sheet' | 'copy';

export function resumeKind(o: {
  codexApp: boolean;
  target: TerminalTarget | null | undefined;
  inOrca: boolean;
  sheetFallback: boolean;
}): ResumeKind {
  if (o.codexApp) return 'codex-app';
  if (o.target?.canFocus) return 'jump';
  if (o.inOrca) return 'orca';
  if (o.sheetFallback) return 'sheet';
  return 'copy';
}

/** The main button's words for `kind` (the terminal's own name when one was found). */
export function resumeLabel(t: Messages, kind: ResumeKind, target?: TerminalTarget | null) {
  switch (kind) {
    case 'codex-app':
      return t.inspector.openInCodex;
    case 'jump':
      return t.terminal.jumpTo(target ? focusName(target) : '');
    case 'orca':
      return t.terminal.jumpTo(t.tmux.place.orca);
    case 'sheet':
      return t.launchSheet.cardContinue;
    case 'copy':
      return t.inspector.copyResume;
  }
}

/**
 * Whether a desk (or any view) offers "go to its terminal": the desktop app can bring one forward
 * and one was found. The screen hidden or the demo never does (the desk's jump says where).
 */
export function canJumpTo(
  target: TerminalTarget | null | undefined,
  o: { jump: boolean; privacy?: boolean; demo?: boolean },
): target is TerminalTarget {
  return o.jump && !o.privacy && !o.demo && !!target?.canFocus;
}

/**
 * The card's tabs for a session, in order: a remote office's colleague has its conversation and
 * details only (no local notes); the Outputs tab where its setting has it on.
 */
export function cardTabs(s: Pick<Session, 'remote'>, outputs: boolean): CardTab[] {
  return (['history', 'overview', 'notes', 'outputs'] as const).filter(
    (tab) =>
      (!s.remote || tab === 'history' || tab === 'overview') && (tab !== 'outputs' || outputs),
  );
}

/**
 * Whether a remote office's Codex chat that cannot be reached here is woken on the office that
 * exported it (the card's wake button in place of its resume button): a root or fork of an
 * interactive conversation, sending on, the screen shown.
 */
export function remoteWakes(
  s: Session,
  o: {
    locatable: boolean;
    sendOn: boolean;
    privacy: boolean;
    remoteLaunch: boolean;
    target: TerminalTarget | null | undefined;
  },
) {
  return (
    !!s.remote &&
    o.locatable &&
    o.sendOn &&
    !o.privacy &&
    o.remoteLaunch &&
    s.provider === 'codex' &&
    ['root', 'fork'].includes(s.relation?.kind ?? 'root') &&
    ['unknown', 'interactive'].includes(s.origin?.kind ?? 'unknown') &&
    (!o.target?.canSend || !!o.target.codexRemote)
  );
}

/** What the session's view knows, and what the window it is drawn in can do. */
export interface SessionActionFacts {
  session: Session;
  privacy: boolean;
  demo: boolean;
  /** The desktop app (not the browser preview). */
  desktop: boolean;
  /** Its colleague's pin, as its desk shows it. */
  pinned: boolean;
  /** `veilToggle` of its colleague; absent when it has no place in the office scene. */
  veil?: { veiled: boolean; ids: string[] };
  /** Why hiding cannot change anything when `veil.ids` is empty (see `veilToggle`). */
  needsPerson?: boolean;
  /** What hiding its whole project hides (`projectVeilIds`); none: not offered. */
  projectVeil?: readonly string[];
  /** How many of those wait for the person: hiding the project takes them too (#540). */
  projectWaiting?: number;
  /** Its terminal as found (`useSendTargets`): null none, undefined not looked up. */
  target?: TerminalTarget | null;
  /** How the main button continues it (`resumeKind`). */
  resume: ResumeKind;
  /** The tab the card shows now. */
  tab?: CardTab;
  /**
   * The card these actions are drawn on: what it shows by itself is marked `onCard` (see
   * `CARD_DRAWN`). `head`: its header carries handing over and the pin too (the big office's
   * card; the card window keeps those two in its menu). Absent: nothing is marked.
   */
  surface?: { head: boolean };
  /** What this window offers: absent or false, the action is not listed. */
  offers: {
    /** The desktop app can bring a terminal forward (`api.jump`). */
    jump?: boolean;
    /** The launch sheet can continue or fork it on this computer. */
    launch?: boolean;
    /** The agent's own session title: null when it can be sent now, else why not. */
    retitle?: RenameBlock | null | false;
    /** Open it in the big office (the dock card). */
    expand?: boolean;
    /** The session brief beta's panel: whether it is open now. */
    brief?: { open: boolean } | false;
    /** The Outputs tab is on. */
    outputs?: boolean;
    /** Zone rules can be edited from here. */
    zones?: boolean;
    /** The card window's own buttons: its pin now, and whether its position is remembered. */
    card?: { pin: CardPin; positionRemembered?: boolean; position?: boolean; busy?: boolean };
    /** The built-in terminal can end the agent it runs (main asks first). */
    end?: boolean;
    /** A remote office's Codex conversation can be woken there (`remoteWakes`). */
    wake?: boolean;
    /** A shell in its folder (the mini terminal) can open here. */
    shell?: boolean;
    /** A handoff packet is being gathered now. */
    handoffBusy?: boolean;
  };
}

/**
 * What the card draws as its own buttons whenever the list has them, and where: the main button
 * (or wake) and the rest of the action row, the header's window, brief and expand buttons, and
 * the tabs. The header's handing over and pin join them where it carries those (`surface.head`).
 */
const CARD_DRAWN: Partial<Record<SessionActionId, CardPlace>> = {
  resume: 'row',
  wake: 'row',
  jump: 'row',
  continue: 'row',
  fork: 'row',
  shell: 'row',
  expand: 'head',
  brief: 'head',
  'tab-history': 'tabs',
  'tab-overview': 'tabs',
  'tab-notes': 'tabs',
  'tab-outputs': 'tabs',
  'card-position': 'head',
  'card-pin': 'head',
  'card-window': 'head',
};
const CARD_HEAD: ReadonlySet<SessionActionId> = new Set<SessionActionId>(['handoff', 'pin']);

/** Whether personal changes (pin, hide, names, zone…) apply: never to a remote office's colleague. */
const remoteOff = (t: Messages, s: Session) => (s.remote ? t.sessionActions.off.remote : undefined);

/** The session's actions in the order the menu lists them (grouped by `SESSION_ACTION_GROUPS`). */
export function sessionActions(t: Messages, f: SessionActionFacts): SessionAction[] {
  const s = f.session;
  const a = t.sessionActions;
  const k = a.keywords;
  const off = a.off;
  const out: SessionAction[] = [];
  const readOnly = s.provider === 'antigravity' && antigravityReadOnly(s.nativeId ?? '');
  const personal = remoteOff(t, s);
  // A remote office's colleague has no handing over or pin in the card's header.
  const drawn = (id: SessionActionId): CardPlace | undefined =>
    !f.surface
      ? undefined
      : (CARD_DRAWN[id] ?? (f.surface.head && !s.remote && CARD_HEAD.has(id) ? 'head' : undefined));
  const add = (action: Omit<SessionAction, 'off' | 'onCard'> & { off?: string | false | null }) => {
    const { off: why, ...rest } = action;
    const place = drawn(rest.id);
    out.push({ ...rest, ...(why ? { off: why } : {}), ...(place ? { onCard: place } : {}) });
  };

  // Open, go, continue. A remote Codex chat that can be woken there offers that instead.
  if (f.offers.wake) add({ id: 'wake', group: 'go', label: t.tmux.wake, keywords: k.resume });
  else
    add({
      id: 'resume',
      group: 'go',
      label: resumeLabel(t, f.resume, f.target),
      keywords: k.resume,
      off: f.demo
        ? off.demo
        : s.remote
          ? off.remote
          : // Bringing a terminal onto the screen is off while it is hidden, as on the desk.
            ['sheet', 'jump', 'orca'].includes(f.resume) && f.privacy
            ? off.privacy
            : f.resume === 'copy' && readOnly
              ? off.readOnly
              : null,
    });
  // Codex's app opens it; its terminal can still be brought forward on its own (off, as the
  // main button's jump is, while the screen is hidden or in the demo).
  if (f.resume === 'codex-app' && f.offers.jump && f.target?.canFocus)
    add({
      id: 'jump',
      group: 'go',
      label: t.terminal.jumpTo(focusName(f.target)),
      keywords: k.resume,
      off: f.demo ? off.demo : f.privacy && off.privacy,
    });
  if (f.offers.launch) {
    // Unless the main button already opens the sheet, or the conversation runs where it goes.
    if (f.resume !== 'sheet' && !f.target?.canFocus)
      add({
        id: 'continue',
        group: 'go',
        label: t.launchSheet.cardContinue,
        keywords: k.resume,
        off: f.privacy && off.privacy,
      });
    if (forksConversation(s))
      add({
        id: 'fork',
        group: 'go',
        label: t.launchSheet.cardFork,
        keywords: k.fork,
        off: f.privacy && off.privacy,
      });
  }
  if (f.offers.shell)
    add({
      id: 'shell',
      group: 'go',
      label: t.shell.openHidden,
      keywords: k.shell,
      off: f.privacy && off.privacy,
    });
  if (f.offers.expand)
    add({ id: 'expand', group: 'go', label: t.inspector.expand, keywords: k.expand });
  if (f.offers.brief)
    add({
      id: 'brief',
      group: 'go',
      label: f.offers.brief.open ? t.brief.panel.collapse : t.brief.panel.expand,
      on: f.offers.brief.open,
      keywords: k.brief,
    });
  for (const tab of cardTabs(s, !!f.offers.outputs))
    add({
      id: `tab-${tab}`,
      group: 'go',
      label: a.tabs[tab],
      on: f.tab === tab,
      keywords: k.tabs[tab],
    });
  add({
    id: 'reveal',
    group: 'go',
    label: t.inspector.revealSource,
    keywords: k.reveal,
    off: f.demo
      ? off.demo
      : !f.desktop
        ? off.browser
        : s.remote
          ? off.remote
          : f.privacy && off.privacy,
  });

  // Tidy the office.
  if (f.veil) {
    const { veiled, ids } = f.veil;
    add({
      id: 'veil',
      group: 'tidy',
      label: veiled ? t.desk.veil.showTitle : t.desk.veil.title,
      on: veiled,
      keywords: k.veil,
      // Hiding is the viewer's own (a remote office's colleague too, as its desk and row do).
      off:
        !ids.length && (veiled ? off.helperDesks : f.needsPerson ? off.needsPerson : off.nothing),
    });
    if (!veiled && f.projectVeil?.length)
      add({
        id: 'veil-project',
        group: 'tidy',
        label: t.desk.veil.zoneTitle,
        keywords: k.veil,
        ...(f.projectWaiting ? { note: t.desk.veil.waiting(f.projectWaiting) } : {}),
      });
  }
  add({
    id: 'pin',
    group: 'tidy',
    label: f.pinned ? t.inspector.unpin : t.inspector.pin,
    on: f.pinned,
    keywords: k.pin,
    off: personal,
  });
  if (s.zone && s.zone !== 'office')
    add({
      id: 'return',
      group: 'tidy',
      label: t.inspector.returnToOffice,
      keywords: k.return,
      off: personal,
    });
  add({
    id: 'archive',
    group: 'tidy',
    label: s.archived ? t.inspector.unarchive : t.inspector.archive,
    on: !!s.archived,
    keywords: k.archive,
    off: personal,
  });
  if (f.offers.zones)
    add({
      id: 'zone',
      group: 'tidy',
      label: t.inspector.zone,
      keywords: k.zone,
      off: personal ?? (f.privacy && off.privacy),
    });

  // Names and looks.
  add({
    id: 'rename',
    group: 'name',
    label: t.inspector.rename,
    keywords: k.rename,
    off: personal,
  });
  if (f.offers.retitle !== undefined && f.offers.retitle !== false)
    add({
      id: 'retitle',
      group: 'name',
      label: t.inspector.sessionTitle.menu,
      keywords: k.rename,
      off:
        personal ??
        (readOnly
          ? off.readOnly
          : f.offers.retitle && t.inspector.sessionTitle.blocks[f.offers.retitle]),
    });
  add({ id: 'pet', group: 'name', label: t.pets.individualTitle, keywords: k.look, off: personal });
  if (!s.attachedTo)
    add({ id: 'desk', group: 'name', label: t.desks.menuItem, keywords: k.look, off: personal });

  // Copy and hand over.
  add({
    id: 'handoff',
    group: 'copy',
    label: t.inspector.packHandoff,
    keywords: k.handoff,
    off: personal ?? (f.privacy ? off.privacy : f.offers.handoffBusy && t.inspector.gathering),
  });
  // The command itself, unless the main button already copies it or opens Codex's app instead.
  if (runsInTerminal(s) && f.resume !== 'copy' && f.resume !== 'codex-app')
    add({
      id: 'copy-resume',
      group: 'copy',
      label: t.inspector.copyResume,
      keywords: k.copy,
      off: f.demo
        ? off.demo
        : s.remote
          ? off.remote
          : !copiesWhileRunning(s) && f.target?.canFocus && off.running,
    });
  if (s.cwd)
    add({
      id: 'copy-path',
      group: 'copy',
      label: a.copyPath,
      keywords: k.copy,
      off: f.privacy && off.privacy,
    });

  // This card's window.
  const card = f.offers.card;
  if (card) {
    const p = t.inspector.card;
    const own = cardOwnWindow(card.pin);
    if (card.position && !own)
      add({
        id: 'card-position',
        group: 'window',
        label: p.rememberPosition,
        on: !!card.positionRemembered,
        keywords: k.window,
        off: card.busy && off.windowBusy,
      });
    if (!own)
      add({
        id: 'card-pin',
        group: 'window',
        label: p.pinLabel(p.pinStates[card.pin], p.pinStates[nextCardPin(card.pin)]),
        on: card.pin !== 'off',
        keywords: k.window,
        off: card.busy && off.windowBusy,
      });
    add({
      id: 'card-window',
      group: 'window',
      label: p.windowLabel(p.pinStates[card.pin], p.pinStates[cardWindowToggle(card.pin)]),
      on: own,
      keywords: k.window,
      off: card.busy && off.windowBusy,
    });
  }

  // End what runs: only the built-in terminal's own agent (main asks before ending it).
  const builtin =
    f.target && (f.target.kind === 'builtin' || focusLocation(f.target)?.kind === 'builtin');
  if (f.offers.end && builtin)
    add({
      id: 'end',
      group: 'end',
      label: t.shell.term.killButton,
      danger: true,
      keywords: k.end,
      off: s.remote ? off.remote : f.privacy && off.privacy,
    });
  return out;
}

/**
 * What hiding offers for a session, from the office: its colleague's own toggle (a run hides with
 * its colleague), whether that colleague waits for the person, and its whole project. Nothing
 * for a session the office scene does not seat (the lounge, the archive).
 */
export function veilFacts(
  model: OfficeModel,
  sessionId: string,
): Pick<SessionActionFacts, 'veil' | 'needsPerson' | 'projectVeil' | 'projectWaiting'> {
  const owner = model.view(sessionId);
  if (!owner) return {};
  // Only a colleague at a desk of the office (a helper by its colleague's desk).
  const host = owner.session.attachedTo ? model.view(owner.session.attachedTo) : undefined;
  if ((host ?? owner).zone !== 'office') return {};
  const veil = veilToggle(model, owner.session.id);
  if (!veil) return {};
  const projectVeil = projectVeilIds(model).get(projectKey(owner.session));
  return {
    veil,
    needsPerson: !!owner.needsPerson,
    projectVeil,
    projectWaiting: projectVeil ? waitingAmong(model, projectVeil) : 0,
  };
}

/**
 * The card menu's list: what the card does not already show by itself. While bubbles are picked
 * their bar stands where the action row is (`rowHidden`): the row's actions are listed then.
 */
export const cardMenuActions = (actions: SessionAction[], o: { rowHidden?: boolean } = {}) =>
  actions.filter((x) => !x.onCard || (x.onCard === 'row' && o.rowHidden));

/** The name's room in a card's header before its buttons fold into the menu, in pixels. */
export const HEAD_NAME_MIN = 92;
/** A header button with its gap, and what the avatar, the gaps and the way back take. */
const HEAD_BUTTON = 32;
const HEAD_AVATAR = 58;
const HEAD_BACK = 36;
/** Which header buttons go into the menu first; the card's pin, its most used, goes last. */
const HEAD_FOLDS: SessionActionId[] = [
  'handoff',
  'card-position',
  'expand',
  'card-window',
  'brief',
  'pin',
  'card-pin',
];

/**
 * The actions of a card whose header is `width` wide inside its padding: buttons that would
 * squeeze the name under `HEAD_NAME_MIN` lose their place in the header, one by one, and so are
 * listed in the menu instead. The menu and close buttons always stay.
 */
export function foldHead(actions: SessionAction[], width: number, back: boolean): SessionAction[] {
  if (!width) return actions;
  const head = HEAD_FOLDS.filter((id) => actions.some((x) => x.id === id && x.onCard === 'head'));
  // The menu and close, without the gap after the last button.
  const fixed = HEAD_AVATAR + (back ? HEAD_BACK : 0) + 2 * HEAD_BUTTON - 2;
  const room = Math.max(0, Math.floor((width - fixed - HEAD_NAME_MIN) / HEAD_BUTTON));
  const folded = new Set(head.slice(0, Math.max(0, head.length - room)));
  if (!folded.size) return actions;
  return actions.map((x) => {
    if (!folded.has(x.id)) return x;
    const { onCard: _, ...rest } = x;
    return rest;
  });
}

/** The action `id` when the card draws its own button for it (whose `off` the button follows). */
export const cardAction = (actions: SessionAction[], id: SessionActionId) =>
  actions.find((x) => x.id === id && x.onCard);

/** A menu this short is read at a glance: no search box, the arrow keys only. */
export const MENU_SEARCH_MIN = 7;
export const menuSearches = (actions: SessionAction[]) => actions.length >= MENU_SEARCH_MIN;

/** Whether an action matches an already normalized query: its label, group and words. */
export function sessionActionMatches(t: Messages, action: SessionAction, q: string) {
  if (!q) return true;
  return paletteNorm(
    `${action.label} ${t.sessionActions.groups[action.group]} ${action.keywords}`,
  ).includes(q);
}

/**
 * The actions for `query`, in the order the menu shows them: an empty query lists them all in
 * the menu's order; a search puts what has the words in its name first — the groups holding such
 * an action, and such actions in their group — before what is found by its group or other names.
 */
export function filterSessionActions(t: Messages, actions: SessionAction[], query: string) {
  const q = paletteNorm(query);
  const found = actions.filter((x) => sessionActionMatches(t, x, q));
  if (!q) return found;
  const rank = (x: SessionAction) => (paletteNorm(x.label).includes(q) ? 0 : 1);
  const groupRank = new Map<SessionActionGroup, number>();
  for (const x of found) groupRank.set(x.group, Math.min(groupRank.get(x.group) ?? 1, rank(x)));
  const order = (g: SessionActionGroup) =>
    groupRank.get(g)! * SESSION_ACTION_GROUPS.length + SESSION_ACTION_GROUPS.indexOf(g);
  return found
    .map((x, i) => ({ x, i }))
    .sort((a, b) => order(a.x.group) - order(b.x.group) || rank(a.x) - rank(b.x) || a.i - b.i)
    .map(({ x }) => x);
}

/** The groups of a filtered list, in the order it shows them. */
export const shownGroups = (actions: SessionAction[]) => [...new Set(actions.map((x) => x.group))];

/** The action Enter runs from the search: the first shown that can run. */
export const firstRunnable = (actions: SessionAction[]) => actions.find((x) => !x.off);
