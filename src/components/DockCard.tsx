import { useSelectedRecord } from '../lib/useSelectedRecord';
import { PetAppearanceContext } from './PetAppearanceContext';
import { DeskAppearanceContext } from './DeskAppearanceContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useOffice } from '../lib/useOffice';
import { useTerminalSend } from '../lib/useTerminalSend';
import { useComposeFocus } from '../lib/useComposeFocus';
import type { CardTarget, CardWindowState, ZoneRule } from '../shared/types';
import type { BookmarkFocus } from '../shared/bookmarks';
import { Inspector } from './Inspector';
import { BriefSide, briefShown } from './SessionBrief';
import { setCardBrief, useBriefPanel } from '../lib/useBriefPanel';
import { cardBriefAside, readCardBrief } from '../shared/card-brief';
import { useI18n } from '../lib/i18n';
import { cardReadSettings } from '../shared/card-reads';
import {
  cardHandAction,
  cardOwnWindow,
  cardPinAction,
  readCardPin,
  type CardPinAction,
} from '../shared/card-windows';
import { sessionName } from '../shared/office';
import { watchUnsaved } from '../lib/unfinished';
import { veilFacts } from '../shared/session-actions';
import { isPaletteKey } from '../shared/quick-switch';
import { isMac } from '../lib/platform';

/**
 * The dock card window: a colleague's card opened at a desk or bubble of the desk pet / row.
 * Same office core and the very same card as the big office's right column — only the frame
 * differs: it is moved by its header, closes on Esc or when the person clicks elsewhere, and
 * "전체 모드" moves to the big office on that colleague.
 */
export function DockCard() {
  const { t } = useI18n();
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((message: string) => {
    setToast(message);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 3600);
  }, []);
  const {
    snapshot,
    model,
    setPrefs,
    patch,
    pin,
    veil,
    receipt,
    returnToOffice,
    bookmark,
    unbookmark,
  } = useOffice(false, notify);
  const send = useTerminalSend(false, notify);
  const [target, setTarget] = useState<CardTarget | null>(null);
  const targetRef = useRef<CardTarget | null>(null);
  const [bookmarkFocus, setBookmarkFocus] = useState<BookmarkFocus | null>(null);
  const focusSerial = useRef(0);
  const receivedTarget = useRef(false);
  const [opened, setOpened] = useState(0);
  const [conversation, setConversation] = useState(0);
  // The quick switch chose this colleague (#466): the caret goes to its message box once that
  // box is there (a slow load too), and the request goes with the colleague it was made for.
  const [compose, setCompose] = useState<{ id: string; n: number } | null>(null);
  const { reload } = send;
  const acceptTarget = useCallback(
    (next: CardTarget | null) => {
      receivedTarget.current = true;
      const previous = targetRef.current;
      targetRef.current = next;
      setTarget(next);
      setBookmarkFocus(
        next?.bookmark
          ? {
              sessionId: next.id,
              eventId: next.bookmark.eventId,
              at: next.bookmark.at,
              key: ++focusSerial.current,
            }
          : null,
      );
      if (!next) return;
      // A bookmark in the same card preserves notes and the pages already read.
      if (previous?.id !== next.id) setOpened((n) => n + 1);
      if (next.conversation) setConversation((n) => n + 1);
      setCompose((c) => (next.compose ? { id: next.id, n: (c?.n ?? 0) + 1 } : null));
      reload();
    },
    [reload],
  );
  const [windowState, setWindowState] = useState<CardWindowState>({
    pinned: false,
    positionRemembered: false,
  });
  const [windowBusy, setWindowBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const stop = api.onCardState?.((state) => {
      if (active) setWindowState(state);
    });
    void api
      .cardState?.()
      .then((state) => {
        if (!active) return;
        setWindowState(state);
        if (!receivedTarget.current && state.target !== undefined) acceptTarget(state.target);
      })
      .catch((e) => notify(e.message));
    return () => {
      active = false;
      stop?.();
    };
  }, [notify, acceptTarget]);
  const changeWindow = async (action: CardPinAction | 'position-on' | 'position-off') => {
    setWindowBusy(true);
    try {
      await api.card?.(action);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setWindowBusy(false);
    }
  };
  const select = (next: CardTarget) => {
    void api.card?.('select', next).catch((e) => notify(e.message));
  };
  useEffect(() => api.onCard?.(acceptTarget), [acceptTarget]);
  // Typed and not saved: this window stays as it is until then (desktop/card-windows.ts `unsaved`).
  useEffect(() => watchUnsaved((on) => api.cardUnsaved?.(on)), []);
  useEffect(() => {
    document.body.classList.add('card-mode');
    // On a Mac the window is vibrant glass (desktop/main.ts): the page lets it show through.
    document.body.classList.toggle('is-mac', /Mac/i.test(navigator.userAgent));
    const key = (e: KeyboardEvent) => {
      // ⌘K (Ctrl+K) here opens the quick switch, as the dock's shortcut does (#466).
      if (api.quickSwitch && isPaletteKey(e, isMac) && !e.defaultPrevented) {
        e.preventDefault();
        void api.quickSwitch.open();
        return;
      }
      if (e.key !== 'Escape' || e.isComposing) return;
      // In a field, Esc leaves the field first, as in the big office.
      const field =
        e.target instanceof Element ? e.target.closest('input, textarea, select') : null;
      if (field instanceof HTMLElement) field.blur();
      else void api.card?.('close');
    };
    // A press on a text box asks for the keyboard: after another app was used (the card kept
    // open, or a jump to the terminal) the caret would blink while keys go to that app. A press
    // anywhere else (a chat bubble to select and copy) makes the card the key window if it is not
    // (main checks the window itself: the page may have the focus while the window is not key),
    // with no activation, so ⌘C reaches it while another app stays in front.
    const press = (e: PointerEvent) => {
      // The card menu's button and the find button too: they open on a box to type into.
      const field =
        e.target instanceof Element
          ? e.target.closest(
              'input, textarea, [contenteditable], .card-menu > button, .card-find-button',
            )
          : null;
      if (field) void api.card?.('focus');
      else void api.card?.('key').catch(() => {});
    };
    // The pointer on the card: a press may follow, so the desktop app keeps ready to take the keys
    // at once (it reads which Space its windows are on while the app is not active, #486). Asked
    // again every second while the pointer stays there, moving or not, so the reading is fresh at
    // the press; the desktop app skips it whenever a reading could change nothing.
    let warming: ReturnType<typeof setInterval> | undefined;
    const warm = () => void api.cardWarm?.();
    const near = () => {
      if (warming || !api.cardWarm) return;
      warm();
      warming = setInterval(warm, 1000);
    };
    const away = () => {
      clearInterval(warming);
      warming = undefined;
    };
    // A hidden card (the preview put away for reuse) is not about to be pressed.
    const hidden = () => {
      if (document.hidden) away();
    };
    const root = document.documentElement;
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', press, true);
    root.addEventListener('pointerenter', near);
    root.addEventListener('pointermove', near, { passive: true });
    root.addEventListener('pointerleave', away);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      document.body.classList.remove('card-mode');
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', press, true);
      root.removeEventListener('pointerenter', near);
      root.removeEventListener('pointermove', near);
      root.removeEventListener('pointerleave', away);
      away();
    };
  }, []);
  const sessions = snapshot?.sessions ?? [];
  const session = useSelectedRecord(snapshot, target?.id);
  // Kept there while the card settles: the card's own opening, or its window getting the keys
  // late, no longer leaves the caret elsewhere (`useComposeFocus`).
  useComposeFocus(compose && target?.id === compose.id ? compose : null, () => setCompose(null));
  const prefs = snapshot?.preferences;
  // What hiding offers for this colleague, as its desk's eye and its project's sign hide.
  const hiding = useMemo(
    () => (session ? veilFacts(model, session.id) : undefined),
    [model, session?.id],
  );
  const cardPin = readCardPin(windowState);
  const ownWindow = cardOwnWindow(cardPin);
  // In its own app window the card fills the system's frame and its header moves the window.
  useEffect(() => {
    document.body.classList.toggle('card-window', ownWindow);
  }, [ownWindow]);
  // The window's title is whose card it is (Mission Control, the Window menu, the taskbar);
  // hidden like the card's name while the screen is shared.
  const title = session
    ? prefs?.privacy
      ? t.inspector.hiddenTeammate
      : sessionName(session)
    : null;
  const appTitle = useRef(document.title);
  useEffect(() => {
    document.title = title ?? appTitle.current;
  }, [title]);
  const close = () => void api.card?.('close');
  // Session brief beta (#462, #500): the desktop app grows the window beside the card and says
  // where the brief went; the card keeps its own spot, inset from the side the brief took.
  const placed = readCardBrief(windowState.brief);
  const beside = windowState.briefBeside !== false;
  useEffect(() => {
    if (api.cardBrief) setCardBrief(placed, beside);
  }, [placed?.side, placed?.width, beside]);
  const briefPanel = useBriefPanel('drawer', false, false);
  const briefOk =
    !!session && !!target && briefShown(prefs?.sessionBrief, session, prefs?.privacy ?? false);
  // Open for a card that has no brief (the beta turned off, privacy on, another colleague without
  // one): closed again, so the window shrinks back to the card. Only once this colleague is in the
  // office as read: a card restored at start may load before the office has its sessions, and
  // its brief stays open meanwhile.
  const settled = !!snapshot && !!session && !!target;
  const placedWidth = placed?.width ?? 0;
  useEffect(() => {
    if (api.cardBrief && placedWidth && settled && !briefOk)
      void api.cardBrief({ open: false, width: placedWidth }).catch(() => {});
  }, [placedWidth, settled, briefOk]);
  const aside = briefOk && briefPanel.open ? cardBriefAside(placed) : 0;
  const inset = aside ? { [placed!.side === 'left' ? 'left' : 'right']: aside } : undefined;
  // The card's own width decides its narrow look (the window is wider by the brief beside it).
  useEffect(() => {
    const narrow = () =>
      document.body.classList.toggle('card-narrow', !!aside && window.innerWidth - aside <= 440);
    narrow();
    window.addEventListener('resize', narrow);
    return () => {
      window.removeEventListener('resize', narrow);
      document.body.classList.remove('card-narrow');
    };
  }, [aside]);
  // A panel of its own next to the card element, beside it or over it, kept mounted as it moves
  // between the two (a drag or the keys widening it keep going); a dialog of the card still comes
  // above it (panel.css).
  const brief = session && target && (
    // Session brief beta (#462): beside the card, or a drawer over its left side; folded by default.
    <BriefSide
      key={`brief:${session.id}`}
      session={session}
      settings={prefs?.sessionBrief}
      stamp={snapshot?.briefStamp}
      demo={false}
      privacy={prefs?.privacy ?? false}
      placement="drawer"
      outputStamp={snapshot?.outputStamp ?? ''}
      outputVisibility={JSON.stringify([prefs?.excludedProjects, prefs?.enabledProviders])}
      notify={notify}
    />
  );
  const content = (
    <>
      <div className="dock-card" style={inset}>
        {session && target ? (
          <Inspector
            onPrefs={setPrefs}
            // A fresh card per colleague: it opens on the conversation.
            key={`${session.id}:${opened}`}
            session={session}
            sessions={sessions}
            colleagues={model.residents}
            notices={snapshot?.notices ?? []}
            memberIds={model.ownerOf(session.id)?.resident?.sessionIds ?? [session.id]}
            resident={model.ownerOf(session.id)}
            onReceipt={receipt}
            onSelect={(id) => select({ id })}
            // Bubbles handed on: a kept card stays on its conversation (`cardHandAction`).
            onHandTo={(id) =>
              void api.card?.(cardHandAction(cardPin), { id }).catch((e) => notify(e.message))
            }
            showConversation={conversation}
            onClose={close}
            onExpand={() => void api.card?.('expand', { id: session.id })}
            onPatch={patch}
            onPin={(s) =>
              void pin(s)
                .then((on) => notify(on ? t.app.toast.pinned : t.app.toast.unpinned))
                .catch((e) => notify((e as Error).message))
            }
            onReturn={returnToOffice}
            veil={hiding}
            onVeil={(ids, on) =>
              void veil(ids, on).then((saved) => {
                if (saved) notify(on ? t.app.toast.hidden : t.app.toast.shown);
              })
            }
            notify={notify}
            demo={false}
            privacy={prefs?.privacy ?? false}
            // Left behind with unsaved words, it reads again once the person is back in it.
            readOnOpen={!windowState.away}
            reading={cardReadSettings(prefs)}
            zoneRules={prefs?.zoneRules ?? []}
            onZoneRules={async (zoneRules: ZoneRule[]) => {
              if (await setPrefs({ zoneRules })) notify(t.app.toast.zonesSaved);
            }}
            terminalSend={send.enabled}
            bookmarked={snapshot?.bookmarked?.[session.id]}
            onBookmark={bookmark}
            bookmarkMarks={snapshot?.bookmarked}
            bookmarkStamp={JSON.stringify([
              snapshot?.bookmarkStamp,
              snapshot?.bookmarked,
              prefs?.excludedProjects,
              prefs?.enabledProviders,
            ])}
            showOutputs={prefs?.cardOutputs !== false}
            showChatOutputs={prefs?.chatOutputs !== false}
            openLatest={prefs?.latestOpen !== false}
            showLiveReply={prefs?.liveReply !== false}
            outputStamp={snapshot?.outputStamp ?? ''}
            outputVisibility={JSON.stringify([prefs?.excludedProjects, prefs?.enabledProviders])}
            sessionBrief={prefs?.sessionBrief}
            onUnbookmark={unbookmark}
            onOpenBookmark={(b) =>
              select({ id: b.sessionId, bookmark: { eventId: b.eventId, at: b.at } })
            }
            focus={bookmarkFocus}
            onFocused={() => setBookmarkFocus(null)}
            movable
            cardPin={cardPin}
            positionRemembered={windowState.positionRemembered}
            windowBusy={windowBusy}
            onCardPin={(next) => void changeWindow(cardPinAction(next))}
            onPositionRemember={(on) => void changeWindow(on ? 'position-on' : 'position-off')}
          />
        ) : null}
        {!(session && target) && (
          <div className="dock-card-empty">
            <p>{snapshot ? t.dock.card.missing : t.dock.card.opening}</p>
            <button className="button subtle" onClick={close}>
              {t.app.close}
            </button>
          </div>
        )}
      </div>
      {brief}
      {/* Above the brief beside or over the card, centred on the card. */}
      {toast && (
        <div className="dock-card-layer" style={inset}>
          <div className="dock-card-toast" role="status">
            {toast}
          </div>
        </div>
      )}
    </>
  );

  return (
    <PetAppearanceContext.Provider value={prefs?.petAppearance}>
      <DeskAppearanceContext.Provider value={prefs?.deskAppearance}>
        {content}
      </DeskAppearanceContext.Provider>
    </PetAppearanceContext.Provider>
  );
}
