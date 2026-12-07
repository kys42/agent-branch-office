import { m } from '../src/shared/i18n/index.js';
import { parseShellFolder, type TermAddOptions } from '../src/shared/term-add.js';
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
  /** The folders a shell may open in now (`shellFolders`). */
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

/** What the "+" menu needs from main: the refusal, or the folders a shell may open in. */
export async function termAddOptions(deps: TermShellDeps): Promise<TermAddOptions> {
  const refusal = shellRefusal(deps);
  if (refusal) return { refusal, folders: [] };
  return { folders: await deps.folders(), home: deps.home };
}

/**
 * Starts a plain shell in `raw` (one of `folders`) and answers its session id. Throws the
 * reason: refused, a folder that went away, the daemon's failure. A request for a folder main
 * does not offer throws `bad shell folder` (the caller answers a bad request).
 */
export async function startShell(deps: TermShellDeps, raw: unknown): Promise<string> {
  const refusal = shellRefusal(deps);
  if (refusal) throw new Error(refusal);
  const cwd = parseShellFolder(raw, await deps.folders());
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
    const late = shellRefusal(deps);
    if (late) throw new Error(late);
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
