import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { LoaderCircle } from 'lucide-react';
import { clearMarks, drawnMatches, markMatches } from '../lib/find-marks';
import { markdownText } from '../lib/markdown-text';
import { useI18n } from '../lib/i18n';
import { isMac } from '../lib/platform';
import {
  FindIndex,
  findStepKey,
  holdSpot,
  matchCount,
  olderSpot,
  sameSpot,
  spotIndex,
  stepSpot,
  type BackResult,
  type FindEntry,
  type FindHit,
  type FindSpot,
  type ReadBack,
} from '../shared/conversation-find';
import type { ConversationView } from '../shared/conversation';
import type { FindOlder } from '../lib/useFindBack';
import { searchHead, searchNorm } from '../shared/search-match';
import type { SessionDetail } from '../shared/types';
import { intlLocale } from '../shared/i18n';
import { FindBar } from './FindBar';

/** A pause this long after the last key looks the words up. */
const TYPING_PAUSE = 120;
/**
 * In the middle of a syllable (ㅂ, 바, 반…) the words are looked up all the same, but only a pause
 * this long goes to a match: the last syllable counts as unfinished until the next key.
 */
const COMPOSING_PAUSE = 600;
/** Reading the messages takes turns this long, so typing and scrolling go on between them. */
const READ_TURN = 8;
/** Reading that takes longer than this says so where the count will be. */
const COUNTING_AFTER = 250;
const NONE: FindHit[] = [];
/** The words last looked for in this window: the row opens on them, selected. */
let lastWords = '';

/**
 * The find row of a card's conversation (#576): every message the conversation shows is searched
 * as its bubble reads, folded ones too; the matches on screen are marked and the current one is
 * brought into view by the conversation (`onLand`). The current match stays itself while the
 * conversation goes on. Earlier messages not loaded yet are read only when asked for
 * (`findOlder`). Typing draws this row alone, never the messages.
 */
export function ConversationFind({
  entries,
  paths,
  asked,
  older,
  oldest,
  view,
  findOlder,
  entriesOf,
  notify,
  onLand,
  onHold,
  onRelease,
  onClose,
}: {
  entries: FindEntry[];
  /** File links show their path beside the label (`markdownText`). */
  paths: boolean;
  /** Changes each time ⌘F asks for the row: the words are selected again. */
  asked: number;
  /** Earlier messages wait to be read. */
  older: boolean;
  /** The first message loaded: what looking back starts from. */
  oldest: string | undefined;
  /** What the conversation is set to show: looking back starts over once that changes. */
  view: ConversationView;
  findOlder?: FindOlder;
  /** A page of earlier messages as this conversation would show it. */
  entriesOf: (page: SessionDetail) => FindEntry[];
  notify: (message: string) => void;
  /** Brings a match into view: its message drawn and opened where folded. */
  onLand: (spot: FindSpot, words: string) => void;
  /** The current match, gone to or not: its message stays drawn. */
  onHold: (spot: FindSpot | null) => void;
  /** No current match any more: the conversation follows new messages as before. */
  onRelease: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const f = t.conversation.find;
  const bar = t.shell.view;
  const row = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(lastWords);
  const [query, setQuery] = useState(text);
  const words = searchHead(searchNorm(query));
  const [index] = useState(() => new FindIndex((body) => markdownText(body, { paths })));
  const [turn, nextTurn] = useReducer((n: number) => n + 1, 0);
  const { hits, done } = useMemo(() => {
    const done = index.readSome(entries, READ_TURN);
    if (done) index.tidy(entries);
    return { hits: words ? index.hits(entries, words) : NONE, done };
  }, [index, entries, words, turn]);
  useEffect(() => {
    if (done) return;
    const timer = setTimeout(nextTurn, 0);
    return () => clearTimeout(timer);
  }, [done, turn, entries]);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [asked]);
  useEffect(() => {
    lastWords = text;
    if (text === query) return;
    if (!text.trim()) return setQuery(text);
    const timer = setTimeout(() => setQuery(text), TYPING_PAUSE);
    return () => clearTimeout(timer);
  }, [text, query]);
  /** Typing rests: the words may be gone to. */
  const [resting, setResting] = useState(true);
  useEffect(() => {
    if (resting) return;
    const timer = setTimeout(() => setResting(true), COMPOSING_PAUSE);
    return () => clearTimeout(timer);
  }, [resting, text]);
  const ready = resting && text === query;

  // Where finding is in the messages not loaded yet: reading them, or how that ended.
  const [back, setBack] = useState<BackResult | 'reading' | null>(null);
  const reading = useRef<AbortController | null>(null);
  /** Where looking for these words goes on from: kept no longer than the row. */
  const lookedTo = useRef<ReadBack | null>(null);
  const stopReading = () => {
    reading.current?.abort();
    reading.current = null;
    above.current = null;
    setBack(null);
  };
  // Other words, other messages shown, or the row closed: what was being read is no longer wanted,
  // and what was read says nothing about them.
  useEffect(
    () => () => {
      stopReading();
      lookedTo.current = null;
    },
    [words, view],
  );
  // Other messages are the first ones now: how looking back from the earlier ones ended is past.
  useEffect(() => setBack((b) => (b === 'reading' ? b : null)), [oldest]);

  /**
   * The current match. None until one was gone to: opening the row on the words from before
   * counts and marks them, and moves nothing.
   */
  const [spot, setSpot] = useState<FindSpot | null>(null);
  /** The words `hits` were last looked at for. */
  const seenWords = useRef(words);
  /** The match last gone to and its words: typing on goes on from there, also past no match. */
  const place = useRef<{ spot: FindSpot; words: string } | null>(null);
  /** The words are new and none of their matches was gone to yet. */
  const due = useRef(false);
  /** The match above which earlier messages were found to hold the words, until they show. */
  const above = useRef<FindSpot | null>(null);
  /** The last step asked for while the messages were still being read. */
  const asking = useRef<1 | -1 | 0>(0);
  const land = (to: FindSpot) => {
    if (!sameSpot(to, spot)) setSpot(to);
    place.current = { spot: to, words };
    onLand(to, words);
  };
  useLayoutEffect(() => {
    if (seenWords.current !== words) {
      seenWords.current = words;
      due.current = !!words;
      above.current = null;
      asking.current = 0;
      if (!words) place.current = null;
    }
    if (!hits.length) {
      if (spot) setSpot(null);
      if (!done || !ready) return;
      // Nothing to go to: a match arriving later is counted, but never moves the reader.
      due.current = false;
      return onRelease();
    }
    if (above.current) {
      const to = olderSpot(hits, above.current);
      if (to) {
        above.current = null;
        return land(to);
      }
    }
    if (due.current) {
      const to = index.landing(entries, hits, words, place.current);
      if (to && ready) {
        due.current = false;
        // What was pressed before is answered by this.
        asking.current = 0;
        return land(to);
      }
      // Where it will go is counted already.
      if (!sameSpot(to, spot)) setSpot(to);
      return;
    }
    if (!done) return;
    // The messages may all have been gone for a moment (read anew): the place is still known.
    const last = spot ?? (place.current?.words === words ? place.current.spot : null);
    const held = last && holdSpot(hits, last);
    if (!held || sameSpot(held, spot)) return;
    setSpot(held);
    place.current = { spot: held, words };
  }, [hits, done, words, ready]);
  useLayoutEffect(() => {
    // Not gone to yet: nothing is drawn or let go of for it.
    if (!due.current) onHold(spot);
  }, [spot]);

  // Marks follow what is drawn: a message opened, one still being written, a page added.
  const mark = useEffectEvent(() => {
    const conversation = row.current?.closest('.conversation');
    if (!conversation) return;
    const found = new Set(hits.map((h) => h.key));
    const ids = new Map(entries.filter((e) => found.has(e.key)).map((e) => [e.id, e.key]));
    const all: StaticRange[] = [];
    let current: StaticRange | undefined;
    for (const el of conversation.querySelectorAll<HTMLElement>('[data-event-id]')) {
      const key = ids.get(el.dataset.eventId!);
      const box = key !== undefined && el.querySelector('.message-text');
      if (!box) continue;
      ids.delete(el.dataset.eventId!);
      const ranges = drawnMatches(box, words);
      if (key === spot?.key) current = ranges[spot.n];
      for (const range of ranges) all.push(range);
    }
    markMatches(all, current);
  });
  // While the messages are being read, only for new words and a new current match: marking takes
  // longer than a turn of reading, so all the others come at once in the end.
  const marked = useRef<{ spot: FindSpot | null; words: string } | null>(null);
  useLayoutEffect(() => {
    const last = marked.current;
    if (!done && last?.spot === spot && last.words === words) return;
    marked.current = { spot, words };
    mark();
  }, [hits, done, spot, words]);
  useLayoutEffect(() => {
    const own = row.current;
    const conversation = own?.closest('.conversation');
    if (!own || !conversation) return;
    const watch = new MutationObserver((changes) => {
      if (changes.some((c) => !own.contains(c.target))) mark();
    });
    watch.observe(conversation, { childList: true, characterData: true, subtree: true });
    return () => {
      watch.disconnect();
      clearMarks();
    };
  }, []);

  const ended = typeof back === 'object' && back?.result === 'end';
  const canLookBack = older && !!findOlder && !ended && !!words;
  const lookBack = async () => {
    // Pressed before the words were looked up here: these come first.
    if (text !== query) return setQuery(text);
    if (!findOlder || !words || back === 'reading') return;
    const run = new AbortController();
    reading.current = run;
    setBack('reading');
    input.current?.focus();
    // Every match of theirs is above the oldest one here.
    const from = { key: hits[0]?.key ?? '', at: hits[0]?.at ?? Infinity, n: 0 };
    const holds = async (page: SessionDetail) => {
      const earlier = entriesOf(page);
      while (!index.readSome(earlier, READ_TURN)) {
        await new Promise((next) => setTimeout(next, 0));
        if (run.signal.aborted) return false;
      }
      const found = index.hits(earlier, words).length > 0;
      if (found) above.current = from;
      index.tidy(entries);
      return found;
    };
    try {
      const result = await findOlder({ kept: lookedTo, holds, signal: run.signal });
      if (run.signal.aborted) return;
      if (result.result !== 'found') above.current = null;
      setBack(result.result === 'found' ? null : result);
    } catch (e) {
      if (run.signal.aborted) return;
      setBack(null);
      notify((e as Error).message);
    }
  };
  const step = (dir: 1 | -1) => {
    // Pressed before the words were looked up, or gone to: that is what it asks for.
    if (text !== query || (due.current && !resting)) {
      setQuery(text);
      return setResting(true);
    }
    if (back === 'reading' || !words) return;
    // Which match comes next is only known once every message is read: the last press waits.
    if (!done) return void (asking.current = dir);
    above.current = null;
    const next = stepSpot(hits, spot, dir);
    // Past the oldest one (or none at all): the messages before the loaded ones come first.
    if ((!next || (next.wrapped && dir < 0)) && canLookBack) return void lookBack();
    if (next) land(next.spot);
  };
  const stepAsked = useEffectEvent(() => {
    const dir = asking.current;
    asking.current = 0;
    // Typed on meanwhile: the step was for the words before.
    if (dir && text === query) step(dir);
  });
  useEffect(() => {
    if (done) stepAsked();
  }, [done, words]);
  const [slow, setSlow] = useState(false);
  const counting = !!words && !done;
  useEffect(() => {
    if (!counting) return;
    const timer = setTimeout(() => setSlow(true), COUNTING_AFTER);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [counting]);
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented) return;
    const at = e.target instanceof Element ? e.target : null;
    // A terminal's keys are its own (Ctrl+G rings there).
    if (at?.closest('.mini-shell, [role="menu"]') || document.querySelector('[role="dialog"]'))
      return;
    const dir = findStepKey(e, isMac);
    if (dir) {
      e.preventDefault();
      return step(dir);
    }
    // Esc in a text box leaves that box first (the row's own box closes the row, FindBar).
    if (e.key !== 'Escape' || at?.closest('input, textarea, select, [contenteditable="true"]'))
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onClose();
  });
  useEffect(() => {
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const total = matchCount(hits);
  const chars = (n: number) => n.toLocaleString(intlLocale());
  const keys = isMac ? { next: '⌘G', prev: '⇧⌘G' } : { next: 'Ctrl+G', prev: 'Ctrl+Shift+G' };
  return (
    <div className="term-find conversation-find" role="search" ref={row}>
      <div className="conversation-find-row">
        <FindBar
          inputRef={input}
          value={text}
          onChange={(value, composing) => {
            // Reading for the words before ends now, not once the new ones are looked up.
            if (back === 'reading') stopReading();
            above.current = null;
            setText(value);
            setResting(!composing);
          }}
          onStep={(backward) => step(backward ? -1 : 1)}
          onClose={onClose}
          label={f.label}
          placeholder={f.label}
          count={
            !words
              ? ''
              : !done
                ? slow
                  ? f.counting
                  : ''
                : total
                  ? bar.matches(spotIndex(hits, spot), total)
                  : bar.noMatch
          }
          names={{ prev: f.prev(keys.prev), next: f.next(keys.next), close: bar.findClose }}
        />
      </div>
      {!!words && older && !!findOlder && (
        <div className="conversation-find-back" role="status">
          {back === 'reading' ? (
            <>
              <LoaderCircle size={12} className="now-spin" aria-hidden />
              <span>{f.reading}</span>
              <button type="button" onClick={stopReading}>
                {f.stop}
              </button>
            </>
          ) : ended ? (
            <span>{f.end}</span>
          ) : (
            <>
              {back?.result === 'more' && <span>{f.notIn(chars(back.read))}</span>}
              <button type="button" onClick={() => void lookBack()}>
                {back?.result === 'more' ? f.goOn : f.older}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
