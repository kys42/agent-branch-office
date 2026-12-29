import { useEffect, useState } from 'react';
import {
  Search,
  ArrowUpRight,
  BookOpen,
  BookmarkCheck,
  FileText,
  X,
  Pin,
  LoaderCircle,
} from 'lucide-react';
import type { Bookmark, Provider, SearchHit, Session } from '../shared/types';
import { PROVIDER_IDS, PROVIDERS, MOODS } from '../shared/types';
import { api } from '../lib/api';
import { Highlight } from './Highlight';
import { Sprite } from './Sprite';
import { ago } from '../lib/format';
import {
  matchReveals,
  NAME_COLUMNS,
  recordLine,
  searchNorm,
  searchWords,
  titledFirst,
} from '../shared/search-match';
import { useI18n } from '../lib/i18n';
import { platformKeys } from '../lib/platform';
import { Bookmarks } from './Bookmarks';
/** The stored text around the match, after any matching field the card does not show. */
function memoryLine(s: Session, snippet: string, query: string) {
  const line = recordLine(snippet || s.action, query, 240, 40);
  const held = searchNorm(line);
  const fields = matchReveals(s, query, NAME_COLUMNS.list, [s.alias || s.title, s.project]);
  return [...fields.filter((f) => !held.includes(searchNorm(f))), line].join(' · ');
}
export function Memory({
  sessions,
  onSelect,
  demo,
  privacy,
  initialQuery = '',
  bookmarkStamp,
  onOpenBookmark,
  onUnbookmark,
  notify,
}: {
  initialQuery?: string;
  sessions: Session[];
  onSelect: (id: string) => void;
  demo: boolean;
  privacy: boolean;
  /** Changes whenever the office's bookmarks do. */
  bookmarkStamp: string;
  onOpenBookmark: (b: Bookmark) => void;
  onUnbookmark: (id: string) => Promise<void>;
  notify: (s: string) => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'search' | 'bookmarks'>('search');
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState(initialQuery),
    [filter, setFilter] = useState<Provider | 'all'>('all'),
    [notesOnly, setNotesOnly] = useState(false),
    [hits, setHits] = useState<SearchHit[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setOffset(0);
  }, [query, filter, notesOnly]);
  useEffect(() => {
    if (mode !== 'search') {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const result = demo
          ? titledFirst(
              sessions.filter((s) => {
                const text = searchNorm(`${s.title} ${s.alias} ${s.project} ${s.notes}`);
                return (
                  searchWords(searchNorm(query)).every((w) => text.includes(w)) &&
                  (filter === 'all' || s.provider === filter)
                );
              }),
              privacy ? '' : query,
            ).map((session) => ({ session, snippet: session.action, eventId: null }))
          : await api.search(query, filter === 'all' ? undefined : filter, {
              offset,
              notesOnly,
              lookahead: true,
            });
        if (active) setHits(result);
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, filter, demo, sessions, mode, offset, notesOnly, privacy]);
  const results = (demo ? hits : hits.slice(0, 50)).filter((h) => !notesOnly || h.session.notes);
  return (
    <div className="memory-page page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t.memory.eyebrow}</span>
          <h1>{t.memory.title}</h1>
          <p>{t.memory.intro}</p>
        </div>
      </header>
      <div className="memory-modes" role="tablist" aria-label={t.memory.modesLabel}>
        {(['search', 'bookmarks'] as const).map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? 'active' : ''}
            onClick={() => setMode(m)}
          >
            {m === 'search' ? <Search size={13} /> : <BookmarkCheck size={13} />}
            {m === 'search' ? t.memory.modeSearch : t.memory.modeBookmarks}
          </button>
        ))}
      </div>
      <div className="memory-search">
        {loading ? <LoaderCircle size={19} className="spin" /> : <Search size={19} />}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={mode === 'search' ? t.memory.placeholder : t.memory.bookmarkPlaceholder}
          aria-label={t.memory.searchLabel}
          maxLength={200}
        />
        {query && (
          <button className="icon-btn" aria-label={t.memory.clear} onClick={() => setQuery('')}>
            <X size={15} />
          </button>
        )}
        <kbd>{platformKeys('⌘K')}</kbd>
      </div>
      {mode === 'bookmarks' ? (
        <Bookmarks
          query={query}
          sessions={sessions}
          privacy={privacy}
          demo={demo}
          stamp={bookmarkStamp}
          onOpen={onOpenBookmark}
          onRemove={onUnbookmark}
          notify={notify}
        />
      ) : (
        <>
          <div className="memory-controls">
            <div className="provider-filters">
              {(['all', ...PROVIDER_IDS] as const).map((p) => (
                <button
                  className={`${filter === p ? 'active' : ''} chip-${p}`}
                  key={p}
                  onClick={() => setFilter(p)}
                >
                  {p !== 'all' && <i />}
                  {p === 'all' ? t.memory.allTools : PROVIDERS[p].name}
                </button>
              ))}
            </div>
            <button
              className={`chip-toggle ${notesOnly ? 'active' : ''}`}
              aria-pressed={notesOnly}
              onClick={() => setNotesOnly(!notesOnly)}
            >
              <BookOpen size={13} />
              {t.memory.withNotes}
            </button>
            {!query && (
              <div className="memory-suggest">
                <span>{t.memory.suggestLabel}</span>
                {t.memory.suggestions.map((word) => (
                  <button key={word} onClick={() => setQuery(word)}>
                    {word}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="results-header">
            <span>{loading ? t.memory.searching : t.memory.results(results.length)}</span>
            {!demo && (offset > 0 || hits.length > 50) && (
              <div className="archive-nav">
                <button disabled={!offset || loading} onClick={() => setOffset(offset - 50)}>
                  {t.memory.previous}
                </button>
                {1 + offset / 50}
                <button
                  disabled={hits.length <= 50 || loading}
                  onClick={() => setOffset(offset + 50)}
                >
                  {t.memory.next}
                </button>
              </div>
            )}
            <span>{query.trim() && !privacy ? t.memory.sortMatch : t.memory.sort}</span>
          </div>
          {error && <div className="inline-error">{error}</div>}
          <div className="memory-grid">
            {results.map(({ session: s, snippet }) => (
              <button className="memory-card" key={s.id} onClick={() => onSelect(s.id)}>
                <div className={`face face-lg face-${s.provider}`}>
                  <Sprite session={s} provider={s.provider} mood="idle" size={40} />
                </div>
                <div className="memory-card-body">
                  <div className="memory-card-top">
                    <span className="project-label">
                      {privacy ? (
                        t.memory.hiddenProject
                      ) : (
                        <Highlight text={s.project} query={query} />
                      )}
                    </span>
                    <span className="memory-provider">{PROVIDERS[s.provider].short}</span>
                  </div>
                  <h3>
                    {privacy ? (
                      t.memory.hiddenTitle
                    ) : (
                      <Highlight text={s.alias || s.title} query={query} />
                    )}
                  </h3>
                  <p>
                    {privacy ? (
                      t.memory.hiddenBody
                    ) : (
                      <Highlight text={memoryLine(s, snippet, query)} query={query} />
                    )}
                  </p>
                  <div className="memory-card-bottom">
                    <span>{ago(s.updatedAt)}</span>
                    <span>
                      {s.notes ? (
                        <>
                          <FileText size={11} />
                          {t.memory.hasNotes}
                        </>
                      ) : (
                        <>
                          <i style={{ background: MOODS[s.status].color }} />
                          {MOODS[s.status].label}
                        </>
                      )}
                    </span>
                  </div>
                </div>
                {s.pinned ? (
                  <Pin size={14} className="memory-go" />
                ) : (
                  <ArrowUpRight size={16} className="memory-go" />
                )}
              </button>
            ))}
          </div>
          {!loading && !results.length && (
            <div className="empty-state">
              <BookOpen size={30} />
              <h3>{t.memory.emptyTitle}</h3>
              <p>{t.memory.emptyBody}</p>
            </div>
          )}
        </>
      )}
      <p className="page-note">{t.memory.note}</p>
    </div>
  );
}
