import {
  codexOriginCache,
  codexTarget,
  findCodexThread,
  QUEUE_MS,
  queueToCodex,
  readCodexOrigin,
} from './codex-queue.js';
import { desktopOwnsThread, sendToCodexDesktop } from './codex-desktop.js';
import {
  defaultTerminalDeps,
  TerminalInputError,
  UnconfirmedSendError,
  type TerminalDeps,
} from './terminals.js';
import type { TerminalHost } from './terminal-host.js';
import type { TerminalTarget } from '../src/shared/types.js';
import { m } from '../src/shared/i18n/index.js';

export interface CodexDestination {
  threadId: string;
  transport: 'queue' | 'desktop';
}
const origin = codexOriginCache();
const cache = new Map<string, { at: number; value: Promise<boolean> }>();
export async function findCodexDestination(
  nativeId: string,
  sourcePath?: string,
  options: { fresh?: boolean; deps?: TerminalDeps } = {},
): Promise<CodexDestination | null> {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nativeId) ||
    !sourcePath
  )
    return null;
  const known = await (options.fresh || options.deps
    ? readCodexOrigin(sourcePath)
    : origin(sourcePath));
  if (!known || known.subagent) return null;
  if (known.originator === 'codex-tui')
    return (await findCodexThread(nativeId, sourcePath, options))
      ? { threadId: nativeId, transport: 'queue' }
      : null;
  if (known.originator !== 'Codex Desktop') return null;
  const home = (options.deps ?? defaultTerminalDeps()).codexHome;
  const key = `${home}\0${nativeId}`;
  let entry = cache.get(key);
  if (!entry || options.fresh || options.deps || Date.now() - entry.at > 3000) {
    entry = { at: Date.now(), value: desktopOwnsThread(home, nativeId) };
    cache.set(key, entry);
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
  }
  return (await entry.value) ? { threadId: nativeId, transport: 'desktop' } : null;
}
export function codexDestinationTarget(
  destination: CodexDestination | null,
  host?: TerminalHost,
): TerminalTarget {
  if (destination?.transport !== 'desktop') {
    const target = codexTarget(host, !!destination);
    return destination ? { ...target, images: codexImages(destination.transport) } : target;
  }
  return {
    kind: 'codex',
    label: 'Codex Desktop',
    status: 'desktop',
    canSend: true,
    canFocus: false,
    desktop: true,
    queues: false,
    images: codexImages('desktop'),
  };
}
/**
 * How images reach each Codex transport: Codex Desktop takes them as local image items; the CLI
 * queue takes text only, so they go as file paths in it.
 */
export const codexImages = (transport: CodexDestination['transport']) =>
  transport === 'desktop' ? ('attach' as const) : ('path' as const);
/**
 * Whether the session's record will show the send as a request. Codex records a message's text
 * only (image items are not text), so images alone to Codex Desktop leave no request there; the
 * queue gets their paths as text.
 */
export const codexRecordsRequest = (
  destination: CodexDestination,
  text: string,
  images: readonly string[],
) => !!text.trim() || (images.length > 0 && destination.transport !== 'desktop');
export async function sendToCodex(
  destination: CodexDestination,
  text: unknown,
  deps = defaultTerminalDeps(),
  beforeSend: () => void | Promise<void> = () => {},
  images: readonly string[] = [],
  /**
   * The time this send has left (an unattended send after a wake, #536 review 10): its waits
   * never outlast it. Missing: their usual limits.
   */
  left?: () => number,
) {
  /** A wait's own limit, cut to the time left (never below a moment). */
  const within = (cap: number) => Math.max(1, Math.min(cap, left?.() ?? cap));
  if (destination.transport === 'desktop')
    return sendToCodexDesktop(
      deps.codexHome,
      destination.threadId,
      text,
      within(15000),
      beforeSend,
      undefined,
      images,
    );
  try {
    await beforeSend();
    return await queueToCodex(destination, text, deps, images, within(QUEUE_MS));
  } catch (error) {
    if (error instanceof TerminalInputError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new TerminalInputError(m().desktop.terminal.codexMissing);
    throw new UnconfirmedSendError(m().desktop.terminal.codexUnconfirmed);
  }
}
