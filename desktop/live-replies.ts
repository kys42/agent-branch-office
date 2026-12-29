import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from 'node:fs';
import path from 'node:path';
import { getLocale } from '../src/shared/i18n/index.js';
import { LIVE_TEXT_MAX, type LiveReply } from '../src/shared/live-reply.js';
import { redact } from '../src/shared/redact.js';
import type { Provider } from '../src/shared/types.js';
import type { LiveReplyAdapter } from './live-reply/types.js';

/*
 * Replies being written now, for every agent that tells them (desktop/live-reply/): each part is
 * a file `<folder>/<terminal session>.<n>` its session's own hook left. They are put together
 * here, in the main process only, and handed to the windows that show that conversation. The
 * collector, the store, notifications and other offices never see them.
 *
 * A session writes only while its mark (`<terminal session>.on`) is there: the app listens (it is
 * open, the setting on, the screen not hidden) and `allowed` says yes for all that is known of the
 * session, asked again on every look. Without a yes the mark goes, its files too, and what was
 * read of it. A file goes as soon as it is read.
 */

/** Unmatched, a finished reply stays this long: the record has it long before. */
export const DONE_MS = 10_000;
/** Two messages closer than this could be taken for each other (`reconcileLive`). */
const CLOSE_MS = 5_000;
/** Finished ones kept for that at most, of one conversation. */
const CLOSE_MAX = 20;
/** With no part for this long, an unfinished one is taken as stopped. */
export const SILENT_MS = 45_000;
/** A file that cannot be read as a part is given up after this long (it is written at once). */
const UNREAD_MS = 5_000;
/** The largest file read: what the hook may write, whatever its shell's block size. */
const FILE_MAX = 512 * 1024;
/** Text put together of one message before redaction; nothing past it can show. */
const RAW_MAX = LIVE_TEXT_MAX * 4;
/** Parts waiting for a lost one, of one message at most. */
const WAITING_MAX = 64;
/** A session just being started counts as running this long, listed yet or not. */
const STARTING_MS = 30_000;
/** Messages let go of that are remembered: a part of one that comes later starts nothing new. */
const GONE_MAX = 200;
/** Files come in bursts: looked at together after this short wait. */
const SETTLE_MS = 25;

const FILE = /^([\w-]{1,64})\.(\d{1,10})$/;
const MARK = /^([\w-]{1,64})\.on$/;
const OPEN_KEY = /-----BEGIN [\w ]*PRIVATE KEY-----(?![\s\S]*-----END [\w ]*PRIVATE KEY-----)/;

interface Message {
  id: string;
  terminal: string;
  /** The folder it was last told from, and its record. */
  cwd?: string;
  record?: string;
  /** Parts by index, until joined into `raw`. */
  parts: Map<number, string>;
  raw: string;
  /** The next part `raw` waits for. */
  next: number;
  /** Too much came after a lost part: it stays at what came before. */
  cut: boolean;
  /** The index of its last part, once told. */
  last: number | null;
  startedAt: number;
  updatedAt: number;
  dropped: boolean;
  /** A newer message began: without its end told by now, this one stopped for good. */
  superseded: boolean;
}

/** All that is known of where a session is. */
export interface Source {
  provider: Provider;
  /** The folder it was launched in. */
  launch?: string;
  /**
   * Its conversations, the one it is in now first: with those it was launched with (a fork's
   * original), or alone once it went on to another.
   */
  nativeIds?: string[];
  /** The folder its last part was told from, and when. */
  reported?: { cwd: string; at: number };
  record?: string;
}

/** A session in the built-in terminal. */
export interface LiveTerminal {
  id: string;
  cwd: string;
  argv: readonly string[];
  /** The conversation its signals name. */
  nativeId?: string;
}

type Told = Pick<Source, 'reported' | 'record'> & { nativeId?: string };

export interface LiveRepliesOptions {
  /** The folder, made and taken away here. */
  dir: string;
  adapters: readonly LiveReplyAdapter[];
  /** Whether the office may read all of this now; not known yet is a no (`refresh` later). */
  allowed?: (who: Source) => boolean;
  now?: () => number;
}

export class LiveReplies {
  /** Told each conversation whose replies changed. */
  onChange?: (provider: Provider, nativeId: string) => void;
  /** By `<provider>:<native id>`, each oldest first. */
  private readonly talks = new Map<string, Message[]>();
  /** The terminal sessions that run, once known. */
  private terminals: readonly LiveTerminal[] | null = null;
  /** Sessions being started (`begin`), not listed yet, and since when. */
  private readonly starting = new Map<string, { session: LiveTerminal; at: number }>();
  /** What each terminal session told last. */
  private readonly told = new Map<string, Told>();
  /** The conversation each terminal session's signals named last. */
  private readonly signalled = new Map<string, string>();
  /** Messages let go of, by `<conversation>:<id>`. */
  private readonly gone = new Set<string>();
  private watcher: FSWatcher | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Null until first told: an app that died may have left its folder. */
  private listening: boolean | null = null;
  private readonly now: () => number;

  constructor(private readonly options: LiveRepliesOptions) {
    this.now = options.now ?? Date.now;
    // What an app that died left: its marks would let sessions go on writing until this one
    // listens, or knows that it should not.
    this.clear();
  }

  /** Whether it listens now: only then is there anything to look for. */
  get on() {
    return !!this.listening;
  }

  /**
   * A session is about to start in this folder: marked now when it may tell, so not even its
   * first words are missed. Answers what its hook is given (`target`).
   */
  begin(sessionId: string, cwd: string, argv: readonly string[]): string {
    const target = this.target(sessionId);
    // Not listening: the list of what runs tells of it if that changes.
    if (!this.listening) return target;
    this.starting.set(sessionId, { session: { id: sessionId, cwd, argv }, at: this.now() });
    this.gate();
    return target;
  }

  /** What `allowed` answers may have changed. */
  refresh() {
    if (!this.listening) return;
    this.gate();
    this.scan();
  }

  /** What a session's hook is given (`LIVE_REPLY_ENV`); it makes nothing. */
  target(sessionId: string): string {
    if (!/^[\w-]{1,64}$/.test(sessionId)) throw new Error('bad session id');
    return path.join(this.options.dir, sessionId);
  }

  /**
   * Starts or stops listening; while listening, follows what may be read. Stopping takes the marks
   * away first, then every file. Never throws.
   */
  listen(on: boolean) {
    if (!on) {
      if (this.listening !== false || existsSync(this.options.dir)) this.stop();
      return;
    }
    if (this.listening) return this.gate();
    try {
      mkdirSync(this.options.dir, { recursive: true, mode: 0o700 });
      if (!lstatSync(this.options.dir).isDirectory()) return;
      chmodSync(this.options.dir, 0o700);
    } catch {
      return; // Tried again on the next call.
    }
    this.listening = true;
    this.gate();
    this.scan();
  }

  /** Marks first, then every file, then the folder. */
  private clear() {
    for (const name of this.names(MARK)) this.remove(name);
    for (const name of this.names()) this.remove(name);
    try {
      rmdirSync(this.options.dir);
    } catch {
      // Not there, something else in it, or a part written just now: `listen(false)` looks again.
    }
  }

  /** Stops, whatever was on. */
  stop() {
    this.listening = false;
    this.terminals = null;
    this.starting.clear();
    this.watcher?.close();
    this.watcher = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.clear();
    const keys = [...this.talks.keys()];
    this.talks.clear();
    for (const key of keys) this.tell(key);
  }

  /** The conversation's replies not known to be recorded, oldest first. */
  of(provider: Provider, nativeId: string): LiveReply[] {
    return (this.talks.get(`${provider}:${nativeId}`) ?? []).map((m) => {
      // Told finished, but a part before its end never came.
      const partial = m.last !== null && m.next <= m.last;
      return {
        id: m.id,
        text: shown(m.raw),
        state: m.dropped ? 'dropped' : m.last !== null ? 'done' : 'writing',
        ...(m.last !== null && { finished: true }),
        ...(partial && { partial }),
        startedAt: m.startedAt,
        updatedAt: m.updatedAt,
      };
    });
  }

  /**
   * Terminal sessions that still run (null: not known now): what the others were writing goes at
   * once. Also looks at the folder again, should its watch have missed something.
   */
  alive(sessions: readonly LiveTerminal[] | null) {
    if (!this.listening) return;
    if (sessions) this.terminals = sessions;
    // Its signals name another conversation than before (`/clear`): that one is asked about now.
    for (const { id, nativeId } of sessions ?? []) {
      if (!nativeId || this.signalled.get(id) === nativeId) continue;
      this.signalled.set(id, nativeId);
      if (this.told.get(id)?.nativeId !== nativeId)
        this.told.set(id, { ...this.told.get(id), nativeId });
    }
    if (sessions)
      for (const id of this.signalled.keys())
        if (!sessions.some((s) => s.id === id)) this.signalled.delete(id);
    this.gate();
    this.scan();
  }

  /** The agent that tells in this session, when all known of the session may be read. */
  private open({ id, cwd, argv }: LiveTerminal): boolean {
    const { nativeId, reported, record } = this.told.get(id) ?? {};
    return this.options.adapters.some(({ provider, launched }) => {
      const ids = launched(argv);
      if (!ids) return false;
      // Another conversation than it was launched with (`/clear`): that one only.
      const others = nativeId && ids.includes(nativeId) ? ids.filter((x) => x !== nativeId) : [];
      const nativeIds = nativeId ? [nativeId, ...others] : ids;
      return this.allowed({ provider, launch: cwd, nativeIds, reported, record });
    });
  }

  private allowed(who: Source): boolean {
    return this.options.allowed?.(who) ?? true;
  }

  /** Whether what was told from this folder, in this conversation, may be read by itself. */
  private ownPlace(provider: Provider, nativeId: string, cwd?: string, record?: string): boolean {
    return !!cwd && this.allowed({ provider, launch: cwd, nativeIds: [nativeId], record });
  }

  private sessions(): LiveTerminal[] {
    return [...(this.terminals ?? []), ...[...this.starting.values()].map((s) => s.session)];
  }

  /** A mark for each session that may tell, and nothing at all of any other. */
  private gate() {
    for (const [id, { at }] of this.starting)
      if (this.now() - at > STARTING_MS || this.terminals?.some((s) => s.id === id))
        this.starting.delete(id);
    const sessions = this.sessions();
    const may = new Set(
      sessions.filter((s) => /^[\w-]{1,64}$/.test(s.id) && this.open(s)).map((s) => s.id),
    );
    const marked = new Set(this.names(MARK).map((name) => MARK.exec(name)![1]));
    for (const id of marked) if (!may.has(id)) this.remove(`${id}.on`);
    for (const name of this.names()) if (!may.has(FILE.exec(name)![1])) this.remove(name);
    if (this.terminals)
      for (const id of this.told.keys())
        if (!sessions.some((s) => s.id === id)) this.told.delete(id);
    // A message told from a folder or conversation left out since goes too, wherever its session
    // is now.
    this.keep(
      (m, provider, nativeId) =>
        may.has(m.terminal) && this.ownPlace(provider, nativeId, m.cwd, m.record),
    );
    for (const id of may)
      if (!marked.has(id))
        try {
          writeFileSync(path.join(this.options.dir, `${id}.on`), '', { mode: 0o600 });
        } catch {
          // Tried again on the next look.
        }
  }

  /** Lets go at once of every message that does not pass. */
  private keep(pass: (m: Message, provider: Provider, nativeId: string) => boolean) {
    for (const [key, list] of this.talks) {
      const provider = key.slice(0, key.indexOf(':')) as Provider;
      const nativeId = key.slice(provider.length + 1);
      const kept = list.filter((m) => pass(m, provider, nativeId));
      if (kept.length === list.length) continue;
      for (const m of list) if (!kept.includes(m)) this.forget(`${key}:${m.id}`);
      this.put(key, kept);
      this.tell(key);
    }
  }

  private forget(message: string) {
    this.gone.add(message);
    if (this.gone.size > GONE_MAX) this.gone.delete(this.gone.values().next().value!);
  }

  /** Reads what is new in the folder, then lets go of what ended. */
  scan() {
    if (!this.listening) return;
    this.follow();
    const changed = new Set<string>();
    const found: { name: string; at: number; size: number }[] = [];
    for (const name of this.names()) {
      try {
        const { mtimeMs, size } = statSync(path.join(this.options.dir, name));
        found.push({ name, at: mtimeMs, size });
      } catch {
        // Gone meanwhile.
      }
    }
    let unread = false;
    let closed = false;
    for (const { name, at, size } of found.sort((a, b) => a.at - b.at)) {
      const key = size <= FILE_MAX ? this.take(name, at) : null;
      if (key === undefined) closed = true;
      else if (key) changed.add(key);
      else if (key === null) {
        if (this.now() - at > UNREAD_MS) this.remove(name);
        else unread = true;
      }
    }
    // One spoke from where it may not: everything of it goes now.
    if (closed) this.gate();
    const next = this.settle(changed);
    for (const key of changed) this.tell(key);
    this.wake(unread ? Math.min(next, 200) : next);
  }

  /**
   * The key of the conversation it belongs to, '' when it is no reply, null when not readable,
   * undefined when its session may not tell.
   */
  private take(name: string, at: number): string | null | undefined {
    let text: string;
    try {
      text = readFileSync(path.join(this.options.dir, name), 'utf8');
    } catch {
      return null;
    }
    for (const { provider, parse } of this.options.adapters) {
      const batch = parse(text);
      if (!batch) continue;
      this.remove(name);
      if (batch === 'ignored') return '';
      const { cwd, record, nativeId } = batch;
      const terminal = FILE.exec(name)![1];
      const reported = cwd ? { cwd, at } : this.told.get(terminal)?.reported;
      this.told.set(terminal, { nativeId, record, reported });
      const session = this.sessions().find((s) => s.id === terminal);
      const key = `${provider}:${nativeId}`;
      if (!session || !this.open(session) || !this.ownPlace(provider, nativeId, cwd, record)) {
        // Its start is lost: nothing of it can show later.
        this.forget(`${key}:${batch.message}`);
        return undefined;
      }
      if (this.gone.has(`${key}:${batch.message}`)) return '';
      const list = this.talks.get(key) ?? [];
      let m = list.find((x) => x.id === batch.message);
      if (!m) {
        m = {
          id: batch.message,
          terminal,
          parts: new Map(),
          raw: '',
          next: 0,
          cut: false,
          last: null,
          startedAt: at,
          updatedAt: at,
          dropped: false,
          superseded: false,
        };
        list.push(m);
      }
      m.cwd = cwd;
      m.record = record;
      if (batch.index >= m.next && !m.cut) m.parts.set(batch.index, batch.text);
      for (let part = m.parts.get(m.next); part !== undefined; part = m.parts.get(m.next)) {
        m.parts.delete(m.next++);
        if (m.raw.length < RAW_MAX) m.raw += part;
      }
      if (m.parts.size > WAITING_MAX) {
        m.cut = true;
        m.parts.clear();
      }
      if (batch.final) m.last = batch.index;
      m.startedAt = Math.min(m.startedAt, at);
      m.updatedAt = Math.max(m.updatedAt, at);
      // Taken as stopped too early: it goes on.
      m.dropped = false;
      list.sort((a, b) => a.startedAt - b.startedAt);
      this.put(key, list);
      return key;
    }
    return null;
  }

  /** Ends and forgets what is due; answers when to look again (ms, `Infinity` for never). */
  private settle(changed: Set<string>): number {
    const now = this.now();
    let next = Infinity;
    for (const [key, list] of this.talks) {
      const kept: Message[] = [];
      /** When the next one began, in a run of close ones up to one that still shows. */
      let run = Infinity;
      let past = 0;
      let newer = false;
      // From the newest: how long one is kept may depend on those after it.
      for (const m of [...list].reverse()) {
        const quiet = now - m.updatedAt;
        const ended = m.last !== null;
        // One message at a time: a newer one means this one stopped without its end told, also
        // once that newer one is gone.
        m.superseded ||= newer;
        newer = true;
        const stopped = !ended && (m.superseded || quiet > SILENT_MS);
        const over = ended || stopped;
        const limit = ended ? DONE_MS : stopped ? SILENT_MS + DONE_MS : SILENT_MS;
        const due = over && quiet > limit;
        if (m.dropped !== (stopped || due)) {
          m.dropped = stopped || due;
          changed.add(key);
        }
        // Kept, not drawn, only in such a run: its message of the record stays its own. Without it
        // the next one would take that, the one after the next one's, and so on.
        const close = run - m.updatedAt < CLOSE_MS;
        if (due && (!close || ++past > CLOSE_MAX)) {
          this.forget(`${key}:${m.id}`);
          continue;
        }
        if (!due) next = Math.min(next, limit - quiet + 1);
        if (!m.dropped || close) run = m.startedAt;
        kept.unshift(m);
      }
      if (kept.length === list.length) continue;
      this.put(key, kept);
      changed.add(key);
    }
    return next;
  }

  private put(key: string, list: Message[]) {
    if (list.length) this.talks.set(key, list);
    else this.talks.delete(key);
  }

  private tell(key: string) {
    const at = key.indexOf(':');
    this.onChange?.(key.slice(0, at) as Provider, key.slice(at + 1));
  }

  /** Never through a link: only the folder made here is read or cleared. */
  private names(kind = FILE): string[] {
    try {
      if (!lstatSync(this.options.dir).isDirectory()) return [];
      return readdirSync(this.options.dir).filter((name) => kind.test(name));
    } catch {
      return [];
    }
  }

  private remove(name: string) {
    try {
      unlinkSync(path.join(this.options.dir, name));
    } catch {
      // Gone already.
    }
  }

  /** Watches the folder (a hint: `alive` looks again anyway). */
  private follow() {
    if (this.watcher) return;
    try {
      const watcher = watch(this.options.dir, { persistent: false }, () => this.wake(SETTLE_MS));
      watcher.on('error', () => {
        watcher.close();
        if (this.watcher === watcher) this.watcher = null;
      });
      this.watcher = watcher;
    } catch {
      this.watcher = null;
    }
  }

  private due = Infinity;
  /** Looks again in `ms`, or sooner when that was asked already. */
  private wake(ms: number) {
    if (!this.listening || ms === Infinity) return;
    const at = Date.now() + ms;
    if (this.timer && this.due <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.due = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.scan();
    }, ms);
    this.timer.unref?.();
  }
}

/** The text as the record would show it; a private key not closed yet shows nothing of itself. */
function shown(raw: string): string {
  const open = OPEN_KEY.exec(raw);
  return redact(open ? raw.slice(0, open.index) : raw, LIVE_TEXT_MAX, getLocale());
}

/** A window that may show conversations. */
export interface LiveReplyViewer {
  readonly id: number;
  send(sessionId: string, replies: LiveReply[]): void;
}

/** Hands each window the replies of the conversations it shows, and of no other. */
export class LiveReplyViews {
  private readonly shown = new Map<number, { viewer: LiveReplyViewer; ids: Map<string, number> }>();
  constructor(
    private readonly replies: Pick<LiveReplies, 'of'>,
    /** The agent and native id of an office session on this computer; null for any other. */
    private readonly find: (id: string) => { provider: Provider; nativeId: string } | null,
  ) {}

  /** The window shows this conversation: told what is being written now, then each change. */
  open(viewer: LiveReplyViewer, id: string) {
    const entry = this.shown.get(viewer.id) ?? { viewer, ids: new Map<string, number>() };
    this.shown.set(viewer.id, entry);
    entry.ids.set(id, (entry.ids.get(id) ?? 0) + 1);
    const known = this.find(id);
    viewer.send(id, known ? this.replies.of(known.provider, known.nativeId) : []);
  }

  close(viewer: number, id: string) {
    const ids = this.shown.get(viewer)?.ids;
    const n = (ids?.get(id) ?? 0) - 1;
    if (n > 0) ids!.set(id, n);
    else ids?.delete(id);
    if (!ids?.size) this.shown.delete(viewer);
  }

  /** The window is gone, or its page started over. */
  forget(viewer: number) {
    this.shown.delete(viewer);
  }

  changed(provider: Provider, nativeId: string) {
    for (const { viewer, ids } of this.shown.values())
      for (const id of ids.keys()) {
        const known = this.find(id);
        if (known?.provider === provider && known.nativeId === nativeId)
          viewer.send(id, this.replies.of(provider, nativeId));
      }
  }
}
