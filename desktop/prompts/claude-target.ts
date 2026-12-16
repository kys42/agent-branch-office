import { open } from 'node:fs/promises';
import type { SessionIdentity } from '../../src/shared/types.js';
import {
  defaultTerminalDeps,
  hostHasSignals,
  hostSignals,
  locateTerminal,
  promptHost,
  stillLive,
  type LiveTerminal,
  type TerminalDeps,
} from '../terminals.js';
import { hostWhere } from '../terminal-host.js';
import { claudeCodeDialogs, parseDialog } from './claude-code.js';
import { parseClaudeSignals, type ClaudeSignals } from './claude-signals.js';
import type { Dialog, DialogCheck, DialogState, OpenCall, PromptTarget } from './types.js';

/*
 * A live Claude Code session as the prompt flow sees it: the terminal it owns (Orca or tmux,
 * desktop/terminals.ts), its process record (same pid, `waiting`, in front of its terminal) and
 * its transcript (which calls are open, whether one got its result). Read fresh on every use.
 */

export interface ClaudeTargetDeps extends TerminalDeps {
  /** The end of a transcript; reads the last 1 MB of the file by default. */
  readTail?: (file: string) => Promise<string>;
}

const TAIL = 1024 * 1024;

async function tail(file: string): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TAIL);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const text = buffer.toString('utf8');
    // A cut start is half a record: skip to the first whole line.
    return length < size ? text.slice(text.indexOf('\n') + 1) : text;
  } finally {
    await handle.close();
  }
}

type Obj = Record<string, any>;
function records(text: string): Obj[] {
  const out: Obj[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r && typeof r === 'object') out.push(r);
    } catch {
      /* a line still being written */
    }
  }
  return out;
}

const blocks = (r: Obj): Obj[] => (Array.isArray(r.message?.content) ? r.message.content : []);
const isResult = (b: Obj) => b?.type === 'tool_result' && typeof b.tool_use_id === 'string';
/** A message the person wrote (not a tool result, not harness metadata): a turn boundary. */
const isPrompt = (r: Obj) =>
  r.type === 'user' &&
  !r.isMeta &&
  !r.isSidechain &&
  (typeof r.message?.content === 'string' ||
    blocks(r).some((b) => b?.type === 'text' && String(b.text ?? '').trim()));

/**
 * The calls of the current turn (after the person's last message) with no result yet, from
 * the main conversation (never a subagent's sidechain).
 */
export const openCallsIn = (text: string): OpenCall[] => recordState(text).open;

/** A transcript read once: the current turn's open calls, and every call with a result. */
export interface RecordState {
  open: OpenCall[];
  results: ReadonlySet<string>;
}

/** The transcript parsed once (`openCallsIn`, and what the hooks are checked against). */
export function recordState(text: string): RecordState {
  const all = records(text);
  const boundary = all.findLastIndex(isPrompt);
  const answered = new Set<string>();
  for (const r of all) for (const b of blocks(r)) if (isResult(b)) answered.add(b.tool_use_id);
  const calls: OpenCall[] = [];
  for (const r of all.slice(boundary + 1)) {
    if (r.type !== 'assistant' || r.isSidechain) continue;
    for (const b of blocks(r))
      if (
        b?.type === 'tool_use' &&
        typeof b.id === 'string' &&
        typeof b.name === 'string' &&
        b.input &&
        typeof b.input === 'object' &&
        !answered.has(b.id)
      )
        calls.push({
          id: b.id,
          tool: b.name,
          input: b.input,
          ...(typeof r.cwd === 'string' ? { cwd: r.cwd } : {}),
        });
  }
  return { open: calls, results: answered };
}

/** The transcript holds a tool result for exactly this call id (parsed, never a substring). */
export const resultIn = (text: string, callId: string) =>
  records(text).some((r) => blocks(r).some((b) => isResult(b) && b.tool_use_id === callId));

/**
 * What Claude Code recorded beside that result (`toolUseResult`: for AskUserQuestion its
 * `questions` and `answers`, measured on 2.1.348); null when the result has none, undefined when
 * there is no result yet.
 */
export function recordIn(text: string, callId: string): unknown {
  const r = records(text).findLast((x) =>
    blocks(x).some((b) => isResult(b) && b.tool_use_id === callId),
  );
  return r ? (r.toolUseResult ?? null) : undefined;
}

/** What the session's hooks tell for sure, settled against its transcript and screen. */
export interface Told {
  /** The dialog the hooks drew last, still open: its tool, and its call when only one fits. */
  open: { tool: string; callId?: string } | null;
  /** Calls that got their answer (`PostToolUse`). */
  done: ReadonlySet<string>;
}

const CLOSED: DialogCheck = { kind: 'closed' };
const UNKNOWN: DialogCheck = { kind: 'unknown' };

/** The transcript as read and parsed at most once for one look (shared by what reads it). */
type ReadRecord = () => Promise<RecordState | null>;

/** A dialog, not a closed prompt or a screen that cannot be read. */
const isDialog = (d: DialogState): d is Dialog =>
  d.kind === 'question' || d.kind === 'review' || d.kind === 'plan' || d.kind === 'permission';

/** The session's hook lines now (#513), null when its host gives none or they say nothing. */
async function heard(live: LiveTerminal, deps: TerminalDeps): Promise<ClaudeSignals | null> {
  const text = await hostSignals(live.host, deps).catch(() => null);
  return text === null ? null : parseClaudeSignals(text, live.process.sessionId);
}

/**
 * What the hooks told, kept to what they tell for sure, checked against the transcript (`record`,
 * read only when there is an open dialog's call to check):
 *
 * - The calls a dialog may be for lose those the transcript has a result for (a denial or Esc
 *   sends no hook): with none left the dialog is closed.
 * - Its call is named only when one is left and the transcript has no other call of that tool
 *   still waiting that the hooks never heard of: such a call means hook lines were lost (an
 *   allowed command still running is a candidate too), and the screen decides as without hooks.
 * - `screen`: closed once the screen shows no dialog (an allowed command still running sends its
 *   `PostToolUse` only when it ends).
 */
async function settle(
  live: LiveTerminal,
  deps: TerminalDeps,
  told: ClaudeSignals,
  record: ReadRecord,
  screen = false,
): Promise<Told> {
  let open: Told['open'] = null;
  if (told.open) {
    const { tool, calls: candidates } = told.open;
    const now = candidates.length ? await record() : null;
    const calls = candidates.filter((id) => !now?.results.has(id));
    if (!candidates.length || calls.length) {
      const unheard =
        !now ||
        now.open.some((c) => c.tool === tool && !told.done.has(c.id) && !candidates.includes(c.id));
      open = { tool, ...(calls.length === 1 && !unheard ? { callId: calls[0] } : {}) };
    }
  }
  if (open && screen) {
    const now = await promptHost(live.host, deps)
      .read()
      .catch(() => null);
    if (now && parseDialog(now).kind === 'closed') open = null;
  }
  return { open, done: told.done };
}

/**
 * The target. `told`: the session's signals when it was found (`signalledTarget`). They only ever
 * add to what the screen and the transcript say, never stand in their way: a dialog the hooks
 * call open is waiting even while the record says busy (a teammate running); the call they name
 * is offered alone when the dialog on screen is that call's (else every call, as without hooks);
 * a call the hooks saw answered is offered no more and counts as answered. Whatever they do not
 * tell (no line yet, a line not read, a dialog they cannot place), the screen and the transcript
 * decide as for any session. Every look reads the hooks again when the host gives them at all,
 * even when they said nothing at first (an empty file, a line half written), and reads them first:
 * a host without them, or hooks with no dialog open, never costs a transcript parse more.
 */
export function claudeTarget(
  live: LiveTerminal,
  transcript: string | undefined,
  deps: ClaudeTargetDeps = defaultTerminalDeps(),
  told: Told | null = null,
): PromptTarget {
  const hooked = hostHasSignals(live.host, deps);
  /** The transcript, read and parsed on first need, once per look. */
  const once = (): ReadRecord => {
    let read: Promise<RecordState | null> | undefined;
    return () => (read ??= readRecord(transcript, deps));
  };
  const signals = async (record: ReadRecord, screen = false) => {
    if (!hooked) return null;
    const now = await heard(live, deps);
    return now ? settle(live, deps, now, record, screen) : null;
  };
  return {
    host: promptHost(live.host, deps),
    where: hostWhere(live.host),
    waiting: live.process.status === 'waiting' || !!told?.open,
    async stillThere() {
      const open = !!(await signals(once(), true))?.open;
      // A background session also needs its window still showing it (desktop/terminals.ts).
      return !!(await stillLive(live, deps, (status) => status === 'waiting' || open).catch(
        () => null,
      ));
    },
    async openCalls() {
      const record = once();
      const now = await signals(record);
      const state = await record();
      if (state === null) return null;
      const calls = state.open.filter((c) => !now?.done.has(c.id));
      // The call the hooks name, when they name one for sure, the transcript has it and the
      // dialog on screen is that call's; else all of them, and the screen tells which.
      const named = now?.open?.callId ? calls.filter((c) => c.id === now.open!.callId) : [];
      if (!named.length) return calls;
      const screen = await promptHost(live.host, deps)
        .read()
        .catch(() => null);
      const dialog = parseDialog(screen);
      return isDialog(dialog) && claudeCodeDialogs.identify(dialog, named).status === 'one'
        ? named
        : calls;
    },
    async hasResult(callId) {
      const record = once();
      if ((await signals(record))?.done.has(callId)) return true;
      const state = await record();
      return state === null ? null : state.results.has(callId);
    },
    async resultOf(callId) {
      const text = await readText(transcript, deps);
      return text === null ? undefined : recordIn(text, callId);
    },
    ...(hooked && {
      async confirmed(): Promise<DialogCheck> {
        // Read here only once the hooks said a dialog is open: no text now is a failed read.
        const text = await hostSignals(live.host, deps).catch(() => null);
        if (text === null) return UNKNOWN;
        const told = parseClaudeSignals(text, live.process.sessionId);
        if (!told?.open) return CLOSED;
        const record = once();
        const now = await settle(live, deps, told, record);
        const state = await record();
        if (state === null) return UNKNOWN;
        if (!now.open) return CLOSED;
        const call = state.open.find((c) => c.id === now.open?.callId);
        if (!call) return UNKNOWN;
        const screen = await promptHost(live.host, deps)
          .read()
          .catch(() => null);
        if (screen === null) return UNKNOWN;
        const dialog = parseDialog(screen);
        if (dialog.kind === 'closed') return CLOSED;
        if (!isDialog(dialog)) return UNKNOWN;
        // Another call's dialog: this one is not on screen.
        return claudeCodeDialogs.identify(dialog, [call]).status === 'one'
          ? { kind: 'open', call: { callId: call.id, tool: call.tool } }
          : CLOSED;
      },
    }),
  };
}

const readText = async (transcript: string | undefined, deps: ClaudeTargetDeps) =>
  transcript ? await (deps.readTail ?? tail)(transcript).catch(() => null) : null;

async function readRecord(transcript: string | undefined, deps: ClaudeTargetDeps) {
  const text = await readText(transcript, deps);
  return text === null ? null : recordState(text);
}

/**
 * `claudeTarget` with the session's signals as they are now. The hooks are read first: a host
 * without them (tmux, Orca), or hooks with nothing open, never reads the transcript here.
 */
export async function signalledTarget(
  live: LiveTerminal,
  transcript: string | undefined,
  deps: ClaudeTargetDeps = defaultTerminalDeps(),
): Promise<PromptTarget> {
  const told = hostHasSignals(live.host, deps) ? await heard(live, deps) : null;
  return claudeTarget(
    live,
    transcript,
    deps,
    told && (await settle(live, deps, told, () => readRecord(transcript, deps), true)),
  );
}

/** The live Claude Code session for a stored one, or null when no terminal has it. */
export async function findClaudeTarget(
  session: SessionIdentity,
  fresh: boolean,
): Promise<PromptTarget | null> {
  const live = await locateTerminal(session.nativeId, { fresh });
  return live ? signalledTarget(live, session.sourcePath) : null;
}
