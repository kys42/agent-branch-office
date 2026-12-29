import { m } from '../src/shared/i18n/index.js';
import { parseShellFolder, TERM_ADD_FOLDERS, type TermAddOptions } from '../src/shared/term-add.js';
import { builtinOptionsPatch } from '../src/shared/builtin-options.js';
import { builtinShellPlan } from './launch/destinations.js';
import type { BuiltinTerminals } from './term-builtin.js';
import { TermHostError } from './term-host/client.js';

/**
 * The terminal manager's "빈 터미널" (#496, docs/development/TERM-HOST.md): the person's login
 * shell as a new built-in terminal session, in a folder main offers (`folders`). The same
 * daemon request as an agent's launch (`create`), no new protocol; refused while screen content
 * is hidden or the built-in terminal is off, with the reason.
 */
export interface TermShellDeps {
  /** This platform has a built-in terminal. */
  supported: boolean;
  /** The person's built-in terminal setting (`preferences.builtinTerminal`). */
  enabled(): boolean;
  /** Screen content is hidden (`preferences.privacy`). */
  hidden(): boolean;
  /**
   * Every folder a shell may open in now (`shellFolders` without a limit: the built-in
   * sessions', asleep ones included, the office's local conversations', then home).
   */
  folders(): Promise<string[]>;
  /** The person's home folder. */
  home: string;
  /** The person's login shell (`loginShell`). */
  loginShell(): Promise<string>;
  directory(cwd: string): Promise<boolean>;
  terminals: Pick<BuiltinTerminals, 'create'>;
  /**
   * Right before the session is created (#458): an earlier install's daemon may be handed over
   * first; answers a release, called once it is created or failed.
   */
  preflight?(cwd: string): Promise<{ release: () => void } | void>;
  env?: NodeJS.ProcessEnv;
  newId?: () => string;
}

/** Why a plain shell cannot open now, in today's language (null: it can). */
export function shellRefusal(deps: Pick<TermShellDeps, 'supported' | 'enabled' | 'hidden'>) {
  if (!deps.supported) return m().launch.builtinUnsupported;
  if (deps.hidden()) return m().shell.term.hidden;
  if (!deps.enabled()) return m().launch.builtinOff;
  return null;
}

/**
 * What the "+" menu needs from main: the refusal, or the folders the header's picker lists (the
 * most recent few, then home). Hidden or turned off while they were read: only the refusal.
 */
export async function termAddOptions(deps: TermShellDeps): Promise<TermAddOptions> {
  const refusal = shellRefusal(deps);
  if (refusal) return { refusal, folders: [] };
  const all = await deps.folders();
  const late = shellRefusal(deps);
  if (late) return { refusal: late, folders: [] };
  const recent = all.filter((f) => f !== deps.home).slice(0, TERM_ADD_FOLDERS - 1);
  return { folders: all.includes(deps.home) ? [...recent, deps.home] : recent, home: deps.home };
}

/** What the terminal manager window may ask the service (`office:call`): its "+" only (#496). */
export const MANAGER_CALLS: ReadonlySet<string> = new Set([
  // The office's projects and conversations, for the launch sheet.
  'snapshot',
  // The sheet's "bring back to the office" for a lounge or archive conversation it resumes.
  'returnToOffice',
  // A successful "go there" from the sheet reads that colleague's results, as in the office.
  'readReplies',
]);
/**
 * Whether the manager window may make this service call. Besides its "+" calls, its ⚙ panel
 * (#535) saves the built-in terminal's own options, and only those (`builtinOptionsPatch`), and
 * the session it shows has its results read (#572): marking read only, no other receipt.
 */
export const managerMayCall = (method: unknown, args?: unknown) =>
  typeof method === 'string' &&
  (MANAGER_CALLS.has(method) ||
    (method === 'notices' && Array.isArray(args) && args.length === 2 && args[1] === 'read') ||
    (method === 'preferences' &&
      Array.isArray(args) &&
      args.length === 1 &&
      builtinOptionsPatch(args[0])));
/**
 * Whether an IPC request comes from the terminal manager's own top frame: its own requests
 * (`office:term-manager`, the "+" shell included) trust nothing else.
 */
export const fromManagerFrame = (from: { manager: boolean; mainFrame: boolean }) =>
  from.manager && from.mainFrame;

/**
 * Starts a plain shell in `raw` (one of `folders`) and answers its session id. Throws the
 * reason: refused, a folder that went away, the daemon's failure. A request for a folder main
 * does not offer throws `bad shell folder` (the caller answers a bad request).
 */
export async function startShell(deps: TermShellDeps, raw: unknown): Promise<string> {
  const refusal = shellRefusal(deps);
  if (refusal) throw new Error(refusal);
  const cwd = parseShellFolder(raw, await deps.folders());
  // Hidden or turned off while the folders were read: the path is dropped, nothing starts.
  const late = shellRefusal(deps);
  if (late) throw new Error(late);
  if (!(await deps.directory(cwd))) throw new Error(m().tmux.folderMissing);
  const plan = builtinShellPlan(
    await deps.loginShell(),
    cwd,
    deps.env ?? process.env,
    deps.newId?.(),
  );
  const pre = await deps.preflight?.(cwd);
  try {
    // Hidden or turned off while the folder was checked: nothing starts.
    const later = shellRefusal(deps);
    if (later) throw new Error(later);
    try {
      return (await deps.terminals.create(plan.spec)).id;
    } catch (error) {
      // The request went out but the connection closed before the answer: it may have started.
      if (error instanceof TermHostError && error.code === 'closed')
        throw new Error(m().launch.builtinUncertain);
      throw new Error(m().launch.builtinFailed((error as Error).message));
    }
  } finally {
    pre?.release();
  }
}
