import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { zoneLabel } from '../shared/zones';
import { Check, CornerDownLeft, EyeOff, FileSearch, LoaderCircle, Search } from 'lucide-react';
import type { OfficeNotice, SearchHit, Session } from '../shared/types';
import { PROVIDERS } from '../shared/types';
import { api } from '../lib/api';
import { sessionName } from '../shared/office';
import {
  paletteNorm,
  paletteRecords,
  paletteSessions,
  paletteStep,
  paletteTitled,
  switchLists,
} from '../shared/palette';
import { recordLine, searchWords } from '../shared/search-match';
import { paletteCommandMatches, paletteListsCommands } from '../shared/palette-commands';
import {
  colleagueKey,
  isTodoGroup,
  triageGroup,
  TRIAGE_LABELS,
  type TriageGroup,
} from '../shared/triage';
import { ago } from '../lib/format';
import { Highlight, SearchReveal } from './Highlight';
import { Sprite } from './Sprite';
import { useI18n } from '../lib/i18n';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  keys?: string;
  icon: ReactNode;
  keywords?: string;
  /** One of many (the settings' menus): listed only for a word that finds it, never by its hint. */
  typedOnly?: boolean;
  /** The quick switch: a rejected command lets the list be used again. */
  run: () => void | Promise<unknown>;
}
type Item =
  | { kind: 'session'; session: Session; group: TriageGroup }
  | { kind: 'hit'; hit: SearchHit }
  | { kind: 'action'; action: PaletteAction }
  | { kind: 'deep'; query: string };

/** What a row stands for: a colleague stays the same one when another of its runs speaks for it. */
const itemKey = (item: Item) =>
  item.kind === 'session'
    ? `s:${colleagueKey(item.session)}`
    : item.kind === 'hit'
      ? `h:${item.hit.session.id}:${item.hit.eventId}`
      : item.kind === 'deep'
        ? 'deep'
        : `a:${item.action.id}`;

const norm = paletteNorm;

/**
 * Jump anywhere without leaving the office: colleagues, recorded text and app actions.
 * `switch`: the dock's quick switch window (#466) — colleagues by their last activity (before
 * typing, those waiting for an answer in a group above, and the main sessions only: helpers show
 * once a search matches them), the commands that make sense from the dock once something is typed
 * (the same list as here, src/shared/palette-commands.ts), the records search below; no Memory
 * drawer there. Its window closes itself after acting on a choice: the chosen card takes the keys
 * before it goes.
 */
export function CommandPalette({
  sessions,
  notices,
  actions,
  demo,
  privacy,
  onClose,
  onSelect,
  onDeepSearch,
  variant = 'office',
  helpers,
  calling,
  nobody,
  room,
}: {
  sessions: Session[];
  notices: OfficeNotice[];
  actions: PaletteAction[];
  demo: boolean;
  privacy: boolean;
  onClose: () => void;
  /** The quick switch: a rejected choice lets the list be used again. */
  onSelect: (id: string) => void | Promise<unknown>;
  onDeepSearch?: (query: string) => void;
  variant?: 'office' | 'switch';
  /** `switch`: the colleagues left out before typing (`quickSwitchHelpers`). */
  helpers?: ReadonlySet<string>;
  /** `switch`: who waits for the person's answer, first in line first (`todoQueue`). */
  calling?: readonly string[];
  /**
   * `switch`: opened to go to whoever waits, and there is nobody to go to: said above the list —
   * or, when a row shows someone who does wait, that only those put away do.
   */
  nobody?: boolean;
  /** The office `sessions` are of, when one of several is chosen (src/shared/rooms.ts). */
  room?: string;
}) {
  const switching = variant === 'switch';
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  // The highlighted row, kept while the list changes under it: the first choice as the list first
  // shows, then the one the person moved to (`rowKey`). Null: nothing listed yet.
  const [picked, setPicked] = useState<string | null>(null);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  // The quick switch chose a session whose card is on its way, or a command that is running: the
  // window keeps the keys until the card has them, but no longer searches or runs anything (a
  // second Enter, a new match).
  const [handing, setHanding] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  const q = norm(query);
  useEffect(() => {
    setHits([]);
    if (q.length < 2 || privacy) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const result = demo
          ? sessions
              .filter((s) => {
                const text = norm(`${s.title} ${s.notes} ${s.action}`);
                return searchWords(q).every((w) => text.includes(w));
              })
              .map((session) => ({ session, snippet: session.action, eventId: null }))
          : await api.search(query);
        if (live) setHits(result);
      } catch {
        if (live) setHits([]);
      } finally {
        if (live) setLoading(false);
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, demo, privacy]);
  const { sections, start } = useMemo(() => {
    const row = (session: Session): Item => ({
      kind: 'session',
      session,
      group: triageGroup(session, notices),
    });
    if (switching && !q) {
      const lists = switchLists(sessions, notices, calling ?? [], privacy, helpers);
      return {
        sections: [
          { title: t.palette.sections.calling, items: lists.calling.map(row) },
          { title: t.palette.sections.recent, items: lists.recent.map(row) },
        ].filter((s) => s.items.length),
        start: lists.start,
      };
    }
    const people = paletteSessions(
      sessions,
      notices,
      q,
      privacy,
      switching ? 'recent' : 'office',
      helpers,
      privacy ? [] : paletteTitled(hits, sessions, q, room),
    );
    const out: { title: string; items: Item[] }[] = [];
    if (people.length)
      out.push({
        title: q ? t.palette.sections.teammates : t.palette.sections.suggested,
        items: people.map(row),
      });
    const acts = paletteListsCommands(switching ? 'switch' : 'office', q)
      ? actions.filter((a) =>
          a.typedOnly
            ? !!q && paletteCommandMatches({ label: a.label, keywords: a.keywords }, q)
            : paletteCommandMatches(a, q),
        )
      : [];
    // A matching command beats a full-text search; record search stays reachable below.
    if (acts.length)
      out.push({
        title: t.palette.sections.actions,
        items: acts.map((action) => ({ kind: 'action', action })),
      });
    if (q.length >= 2 && !privacy)
      out.push({
        title: t.palette.sections.records,
        items: [
          ...paletteRecords(hits, people).map((hit) => ({ kind: 'hit' as const, hit })),
          ...(switching || !onDeepSearch ? [] : [{ kind: 'deep' as const, query }]),
        ],
      });
    return { sections: out, start: 0 };
  }, [
    sessions,
    notices,
    hits,
    actions,
    q,
    privacy,
    query,
    t,
    switching,
    onDeepSearch,
    helpers,
    calling,
    room,
  ]);
  const flat = sections.flatMap((s) => s.items);
  // Of this search: another one, or its records arriving, chooses anew.
  const rowKey = (item: Item) => `${hits.length}:${q}:${itemKey(item)}`;
  const at = flat.findIndex((item) => rowKey(item) === picked);
  const active = at >= 0 ? at : start;
  const pick = (i: number) => flat[i] && setPicked(rowKey(flat[i]));
  // Enter opens the row that was highlighted, never one that slipped under it since (a session
  // that just called is the newest). Gone from the list, the first choice is made anew. Set while
  // drawing, not in an effect: a key pressed before that ran would be undone by it.
  const shown = flat[active] ? rowKey(flat[active]) : null;
  if (shown !== null && shown !== picked) setPicked(shown);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const run = (item: Item | undefined) => {
    if (!item || handing) return;
    // The quick switch window closes itself once the chosen card has the keys.
    if (!switching) onClose();
    else setHanding(true);
    const chosen =
      item.kind === 'session'
        ? onSelect(item.session.id)
        : item.kind === 'hit'
          ? onSelect(item.hit.session.id)
          : item.kind === 'action'
            ? item.action.run()
            : onDeepSearch?.(item.query);
    if (chosen instanceof Promise) chosen.catch(() => setHanding(false));
  };
  // Told by the rows on screen: never "nobody waits" above one that does. The shortcut goes to
  // everyone but those the person hid or archived (`todoQueue`), so a row left is one of them.
  const away = flat.some((item) => item.kind === 'session' && isTodoGroup(item.group));
  const note = !nobody || q ? null : away ? 'away' : 'nobody';
  let index = -1;
  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`palette ${switching ? 'palette-switch' : ''}`}
        role="dialog"
        aria-modal="true"
        data-passing=""
        aria-label={switching ? t.palette.quickSwitch.dialog : t.palette.dialog}
        onKeyDown={(e) => {
          // Handing over to the chosen card: only Esc still counts.
          if (handing && e.key !== 'Escape') {
            e.preventDefault();
            return;
          }
          if (e.key === 'Escape') {
            e.stopPropagation();
            e.preventDefault();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            pick(paletteStep(active, 1, flat.length));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            pick(paletteStep(active, -1, flat.length));
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            run(flat[active]);
          }
        }}
      >
        <label className="palette-input">
          {loading ? <LoaderCircle size={17} className="spin" /> : <Search size={17} />}
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={flat.length ? `palette-${active}` : undefined}
            aria-label={switching ? t.palette.quickSwitch.search : t.palette.search}
            placeholder={switching ? t.palette.quickSwitch.placeholder : t.palette.placeholder}
            value={query}
            readOnly={handing}
            aria-busy={handing || undefined}
            aria-describedby={note ? 'palette-note' : undefined}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>esc</kbd>
        </label>
        {note && (
          <p className="palette-note" id="palette-note" role="status">
            {note === 'away' ? <EyeOff size={14} /> : <Check size={14} />}
            {t.palette.quickSwitch[note]}
          </p>
        )}
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {sections.map((section) => (
            <div
              key={section.title}
              className="palette-section"
              role="group"
              aria-label={section.title}
            >
              <h3>{section.title}</h3>
              {section.items.map((item) => {
                index += 1;
                const i = index;
                return (
                  <div
                    key={itemKey(item)}
                    id={`palette-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={i === active}
                    className={`palette-item ${i === active ? 'active' : ''}`}
                    onMouseMove={() => pick(i)}
                    onClick={() => run(item)}
                  >
                    {item.kind === 'session' ? (
                      <>
                        <span className={`face face-${item.session.provider}`}>
                          <Sprite
                            session={item.session}
                            provider={item.session.provider}
                            mood={item.session.status}
                            size={24}
                          />
                        </span>
                        <div>
                          <b>
                            {privacy ? (
                              PROVIDERS[item.session.provider].name
                            ) : (
                              <Highlight text={sessionName(item.session)} query={q} />
                            )}
                          </b>
                          <small>
                            {privacy ? (
                              t.palette.hidden
                            ) : (
                              <>
                                <SearchReveal session={item.session} query={q} width="palette" />
                                <Highlight text={zoneLabel(item.session)} query={q} />
                              </>
                            )}{' '}
                            · {ago(item.session.updatedAt)}
                          </small>
                        </div>
                        <em className={`palette-group group-${item.group}`}>
                          {TRIAGE_LABELS[item.group]}
                        </em>
                      </>
                    ) : item.kind === 'hit' ? (
                      <>
                        <span className={`face face-${item.hit.session.provider}`}>
                          <Sprite
                            session={item.hit.session}
                            provider={item.hit.session.provider}
                            mood="idle"
                            size={24}
                          />
                        </span>
                        <div>
                          <b>
                            <Highlight text={sessionName(item.hit.session)} query={q} />
                          </b>
                          <small>
                            <Highlight
                              text={recordLine(item.hit.snippet || item.hit.session.action, q)}
                              query={q}
                            />
                          </small>
                        </div>
                      </>
                    ) : item.kind === 'deep' ? (
                      <>
                        <span className="palette-icon">
                          <FileSearch size={15} />
                        </span>
                        <div>
                          <b>{t.palette.deep(item.query)}</b>
                          <small>{t.palette.deepHint}</small>
                        </div>
                      </>
                    ) : (
                      <>
                        <span className="palette-icon">{item.action.icon}</span>
                        <div>
                          <b>{item.action.label}</b>
                          {item.action.hint && <small>{item.action.hint}</small>}
                        </div>
                        {item.action.keys && <kbd>{item.action.keys}</kbd>}
                      </>
                    )}
                    {i === active && <CornerDownLeft size={13} className="palette-enter" />}
                  </div>
                );
              })}
            </div>
          ))}
          {!flat.length && <div className="empty-small">{t.palette.empty}</div>}
        </div>
        <div className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {t.palette.foot.move}
          </span>
          <span>
            <kbd>↵</kbd> {t.palette.foot.open}
          </span>
          {!switching && (
            <span>
              <kbd>?</kbd> {t.palette.foot.all}
            </span>
          )}
          {switching && (
            <span>
              <kbd>esc</kbd> {t.palette.foot.close}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
