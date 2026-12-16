import { open } from 'node:fs/promises';
import type { SessionIdentity } from '../../src/shared/types.js';
import {
  defaultTerminalDeps,
  hostSignals,
  locateTerminal,
  promptHost,
  stillLive,
  type LiveTerminal,
  type TerminalDeps,
} from '../terminals.js';
import { hostWhere } from '../terminal-host.js';
import { parseDialog } from './claude-code.js';
import { parseClaudeSignals } from './claude-signals.js';
import type { OpenCall, PromptTarget } from './types.js';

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
export function openCallsIn(text: string): OpenCall[] {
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
  return calls;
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

/**
 * What the session's own hooks told (#513), null when its host gives none (tmux, Orca, a built-in
 * session started before them). Only what they tell for sure: the calls a dialog may be for lose
 * those the transcript has a result for (a denial or Esc sends no hook); with none left the
 * dialog is closed, with one it is that call's. `screen`: also closed once the screen shows no
 * dialog (an allowed command still running sends its `PostToolUse` only when it ends).
 */
async function signalsOf(
  live: LiveTerminal,
  deps: TerminalDeps,
  transcript: () => Promise<string | null>,
  screen = false,
): Promise<Told | null> {
  const text = await hostSignals(live.host, deps).catch(() => null);
  const told = text === null ? null : parseClaudeSignals(text, live.process.sessionId);
  if (!told) return null;
  let open: Told['open'] = null;
  if (told.open) {
    const record = told.open.calls.length ? await transcript() : null;
    const calls = told.open.calls.filter((id) => !(record !== null && resultIn(record, id)));
    if (!told.open.calls.length || calls.length)
      open = { tool: told.open.tool, ...(calls.length === 1 ? { callId: calls[0] } : {}) };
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
 * The target. `told`: the session's signals when it was found (`signalsOf`). They only ever add
 * to what the screen and the transcript say, never stand in their way: a dialog the hooks call
 * open is waiting even while the record says busy (a teammate running) and narrows the calls
 * offered for identification to its own when the transcript has it; a call the hooks saw answered
 * is offered no more and counts as answered. Whatever they do not tell (no line, a line not read,
 * a dialog they cannot place), the screen and the transcript decide as for any session.
 */
export function claudeTarget(
  live: LiveTerminal,
  transcript: string | undefined,
  deps: ClaudeTargetDeps = defaultTerminalDeps(),
  told: Told | null = null,
): PromptTarget {
  const read = async () =>
    transcript ? await (deps.readTail ?? tail)(transcript).catch(() => null) : null;
  const signals = (screen = false) =>
    told ? signalsOf(live, deps, read, screen) : Promise.resolve(null);
  return {
    host: promptHost(live.host, deps),
    where: hostWhere(live.host),
    waiting: live.process.status === 'waiting' || !!told?.open,
    async stillThere() {
      const open = !!(await signals(true))?.open;
      // A background session also needs its window still showing it (desktop/terminals.ts).
      return !!(await stillLive(live, deps, (status) => status === 'waiting' || open).catch(
        () => null,
      ));
    },
    async openCalls() {
      const text = await read();
      if (text === null) return null;
      const now = await signals();
      const calls = openCallsIn(text).filter((c) => !now?.done.has(c.id));
      if (!now?.open) return calls;
      // The call the hooks name; with two of that tool waiting, those (the screen tells which).
      // None of them in the transcript yet: as without hooks.
      const { tool, callId } = now.open;
      const named = calls.filter((c) => (callId ? c.id === callId : c.tool === tool));
      return named.length ? named : calls;
    },
    async hasResult(callId) {
      if ((await signals())?.done.has(callId)) return true;
      const text = await read();
      return text === null ? null : resultIn(text, callId);
    },
    async resultOf(callId) {
      const text = await read();
      return text === null ? undefined : recordIn(text, callId);
    },
  };
}

/** `claudeTarget` with the session's signals as they are now (none for a host without them). */
export async function signalledTarget(
  live: LiveTerminal,
  transcript: string | undefined,
  deps: ClaudeTargetDeps = defaultTerminalDeps(),
): Promise<PromptTarget> {
  const read = async () =>
    transcript ? await (deps.readTail ?? tail)(transcript).catch(() => null) : null;
  return claudeTarget(live, transcript, deps, await signalsOf(live, deps, read, true));
}

/** The live Claude Code session for a stored one, or null when no terminal has it. */
export async function findClaudeTarget(
  session: SessionIdentity,
  fresh: boolean,
): Promise<PromptTarget | null> {
  const live = await locateTerminal(session.nativeId, { fresh });
  return live ? signalledTarget(live, session.sourcePath) : null;
}
