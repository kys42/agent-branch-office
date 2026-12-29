import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { addToDraft, draftHead } from '../shared/bubble-share';

const listeners = new Set<() => void>();
const storageKey = (draftKey: string) => `office:reply-draft:v1:${draftKey}`;

/** A colleague's chat box draft, kept per run (the card's `draftKey`), not per window. */
export function replyDraftKey(id: string, demo: boolean) {
  return `${demo ? 'demo' : 'live'}:${id}`;
}
// If storage is unavailable, keep edits through unmounts in this window.
const unsaved = new Map<string, string>();

function read(key: string) {
  if (unsaved.has(key)) return unsaved.get(key)!;
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function put(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
}

/**
 * What a box held each time something was put after it (`addToComposerDraft`,
 * `keepInComposerDraft`), as long as it still begins with that: a send of it under way then
 * clears its own words only (`clearSentDraft`). Beside the draft, as another window may add.
 */
const joinedKey = (key: string) =>
  key.replace(/^office:reply-draft:/, 'office:reply-draft-joined:');
/**
 * What `clearSentDraft` took off the front of a box, part by part, since the person last changed
 * it: a send of the whole that began before that (two under way at once) then takes the rest too.
 */
const cutKey = (key: string) => key.replace(/^office:reply-draft:/, 'office:reply-draft-cut:');

/**
 * What the card says of a kept reply in its box that no notification could tell of (#575):
 * `maybe` it went, or it did `not`. As long as the box holds anything.
 */
const noteKey = (key: string) => key.replace(/^office:reply-draft:/, 'office:reply-draft-note:');
export type KeptNote = 'maybe' | 'not';

function list(key: string): string[] {
  try {
    const rows: unknown = JSON.parse(read(key) || '[]');
    return Array.isArray(rows) ? rows.filter((r) => typeof r === 'string') : [];
  } catch {
    return [];
  }
}
function putList(key: string, rows: string[]) {
  if (rows.length || read(key)) put(key, rows.length ? JSON.stringify(rows) : '');
}

/**
 * Something was put after `before`, by the app and not typed. Noted only once the box really
 * holds that: else what the person writes there would be taken for it.
 */
function join(key: string, before: string) {
  if (before.trim()) putList(joinedKey(key), [...list(joinedKey(key)), before]);
}

function write(key: string, value: string) {
  put(key, value);
  // Edited since so that it no longer begins with it: typed again later, it is something new.
  const held = list(joinedKey(key));
  const still = held.filter((before) => value.startsWith(draftHead(before)));
  if (still.length < held.length) putList(joinedKey(key), still);
  if (!value) {
    putList(cutKey(key), []);
    if (read(noteKey(key))) put(noteKey(key), '');
  }
  for (const listener of listeners) listener();
}

/** The person changed the box: what it holds now is new, whatever went out before. */
function edit(key: string, value: string) {
  if (value !== read(key)) putList(cutKey(key), []);
  write(key, value);
}

/** What the chat box of this run holds, and holds from now on (every edit). */
export const composerDraft = (draftKey: string) => read(storageKey(draftKey));
export const setComposerDraft = (draftKey: string, value: string) =>
  edit(storageKey(draftKey), value);

/**
 * `sent` went out: it leaves the box. The rest of the box stays when something was put after it
 * meanwhile (left whole, it would go out a second time with the next send). Anything else the
 * person made of the box since is theirs, and stays as it is.
 */
export function clearSentDraft(draftKey: string, sent: string) {
  const key = storageKey(draftKey);
  const now = read(key);
  const cuts = list(cutKey(key));
  // As it was sent, and as what is left of it here once its first parts were taken off.
  const texts = [
    sent,
    ...cuts
      .map((_, i) => cuts.slice(i).join(''))
      .filter((head) => sent.startsWith(head))
      .map((head) => sent.slice(head.length)),
  ];
  if (texts.includes(now)) return write(key, '');
  const befores = list(joinedKey(key));
  const text = texts.find((t) => befores.includes(t) && now.startsWith(draftHead(t)));
  if (text === undefined) return;
  const head = draftHead(text);
  putList(cutKey(key), [...cuts, head]);
  putList(
    joinedKey(key),
    befores.filter((b) => b.startsWith(head)).map((b) => b.slice(head.length)),
  );
  write(key, now.slice(head.length));
}

/**
 * Puts handed text after what a colleague's chat box already holds (bubbles handed on from
 * another card, #377), as a draft only: its card, open here or in another window, shows it and
 * nothing is sent. False, and nothing changes, when the two would not fit the box.
 */
export function addToComposerDraft(draftKey: string, text: string) {
  const key = storageKey(draftKey);
  const before = read(key);
  const next = addToDraft(before, text);
  if (next === null) return false;
  write(key, next);
  join(key, before);
  return true;
}

/** The kept replies already put in a box, beside the drafts: the last few, by their own keys. */
const APPLIED_KEY = 'office:reply-draft-applied:v1';
const APPLIED_MAX = 200;
function applied(): string[] {
  const keys: unknown = JSON.parse(localStorage.getItem(APPLIED_KEY) ?? '[]');
  return Array.isArray(keys) ? keys.filter((k) => typeof k === 'string') : [];
}

/** Saves all of it, or (throwing) leaves everything as it was. */
function saveAll(rows: [key: string, value: string][]) {
  const before = rows.map(([key]) => localStorage.getItem(key));
  let saved = 0;
  try {
    for (const [key, value] of rows) {
      localStorage.setItem(key, value);
      saved++;
    }
  } catch (error) {
    rows.slice(0, saved).forEach(([key], i) => {
      const old = before[i];
      if (old === null) localStorage.removeItem(key);
      else localStorage.setItem(key, old);
    });
    throw error;
  }
}

/**
 * Puts words the person already sent off (a notification's reply that did not go out, #575)
 * after what the colleague's chat box holds, whatever the length: nothing typed is cut or
 * turned away, and a send of too much says so. True once they are in: `replyKey` is remembered,
 * so the same reply handed out again (the app never heard it was kept) adds nothing, even after
 * the person sent or erased it. False, and nothing changes, when it could not be saved: the app
 * then keeps them. `tell`: the card says how it went, saved with the words or not at all.
 */
export function keepInComposerDraft(
  draftKey: string,
  replyKey: string,
  text: string,
  tell?: KeptNote,
) {
  const key = storageKey(draftKey);
  try {
    let done: string[] = [];
    try {
      done = applied();
    } catch (error) {
      // Not a list: started over. Storage itself out of reach: nothing can be kept here.
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (done.includes(replyKey)) return true;
    const before = read(key);
    const note = noteKey(key);
    saveAll([
      [key, addToDraft(before, text, Infinity)!],
      // Without it, the next time would add the reply again.
      [APPLIED_KEY, JSON.stringify([...done, replyKey].slice(-APPLIED_MAX))],
      // Two in one box: that one of them may have gone matters more.
      ...(tell ? [[note, read(note) === 'maybe' ? 'maybe' : tell] as [string, string]] : []),
    ]);
    unsaved.delete(key);
    if (tell) unsaved.delete(note);
    join(key, before);
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return true;
}

/** Write on each edit: a native popup can disappear without an unmount/blur callback. */
export function useComposerDraft(draftKey?: string) {
  const key = draftKey ? storageKey(draftKey) : null;
  const [localText, setLocalText] = useState('');
  const local = useRef('');
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!key) return () => {};
      listeners.add(listener);
      const changed = (event: StorageEvent) => {
        if (event.key !== null && event.key !== key && event.key !== noteKey(key)) return;
        unsaved.delete(event.key ?? key);
        listener();
      };
      window.addEventListener('storage', changed);
      return () => {
        listeners.delete(listener);
        window.removeEventListener('storage', changed);
      };
    },
    [key],
  );
  const snapshot = useCallback(() => (key ? read(key) : ''), [key]);
  const saved = useSyncExternalStore(subscribe, snapshot, () => '');
  const noted = useCallback(() => (key ? read(noteKey(key)) : ''), [key]);
  const note = useSyncExternalStore(subscribe, noted, () => '');
  // An edit renders this box at once, store listener or not: React puts a controlled box back to
  // the value it rendered right after the input event, so a keystroke the store's subscription
  // did not pass on in time (a card still mounting under load) was wiped from the box, and the
  // next keystroke saved over it (#556).
  const [, edited] = useState(0);
  const setText = (value: string) => {
    if (key) {
      edit(key, value);
      edited((n) => n + 1);
    } else {
      local.current = value;
      setLocalText(value);
    }
  };
  return {
    text: key ? saved : localText,
    /** What the card says of a reply kept here (`keepInComposerDraft`), or null. */
    keptNote: note === 'maybe' || note === 'not' ? (note as KeptNote) : null,
    setText,
    // Sending may finish after closing the popup or editing from another window.
    // Clear only the text that actually went out, using the captured destination key.
    clearText: (sent: string) => {
      if (draftKey) {
        clearSentDraft(draftKey, sent);
        edited((n) => n + 1);
      } else if (local.current === sent) setText('');
    },
  };
}
