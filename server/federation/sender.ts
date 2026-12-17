import type { Session, TerminalTarget } from '../../src/shared/types.js';
import {
  defaultTerminalDeps,
  locateTerminal,
  terminalTarget,
  sendToTerminal,
  forgetTerminal,
} from '../../desktop/terminals.js';
import {
  findCodexDestination,
  sendToCodex,
  codexDestinationTarget,
} from '../../desktop/codex-send.js';
import { composerFor } from '../../desktop/composer/index.js';
import { TermBuiltin } from '../../desktop/term-builtin.js';
import { findAgyTerminal } from '../../desktop/agy-terminal.js';
import { peerTerminalDeps } from './wake.js';

/** Only the owning computer resolves native paths/processes. No handles come from the client. */
export interface PeerSender {
  target(session: Session): Promise<TerminalTarget | null>;
  send(session: Session, text: string, authorized: () => void): Promise<void>;
}
export function nativePeerSender(
  profileDir: () => string | undefined,
  /** The Claude profiles' process-record folders (src/shared/claude-profiles.ts), from settings. */
  claudeProfileDirs: () => readonly string[] = () => [],
): PeerSender {
  let profile: string | undefined;
  let deps = { ...defaultTerminalDeps(), extraSessionsDirs: claudeProfileDirs };
  function localTerminalDeps() {
    const current = profileDir();
    if (profile !== current) {
      profile = current;
      deps = {
        ...defaultTerminalDeps(),
        builtin: current ? new TermBuiltin({ dataDir: current }) : undefined,
        extraSessionsDirs: claudeProfileDirs,
      };
    }
    return deps;
  }
  function locate(s: Session, fresh = false) {
    const options = { deps: localTerminalDeps(), fresh };
    if (s.provider === 'antigravity') return findAgyTerminal(s.nativeId, options);
    return s.provider === 'claude' ? locateTerminal(s.nativeId, options) : null;
  }
  return {
    async target(s) {
      if (s.provider === 'codex') {
        const destination = await findCodexDestination(s.nativeId, s.sourcePath);
        return destination ? codexDestinationTarget(destination) : null;
      }
      const live = await locate(s);
      if (!live) return null;
      const target = terminalTarget(live, composerFor(s.provider));
      return { ...target, canFocus: false, focus: undefined, label: '' };
    },
    async send(s, text, authorized) {
      if (s.provider === 'codex') {
        const thread = await findCodexDestination(s.nativeId, s.sourcePath, { fresh: true });
        if (!thread) throw new Error('unavailable');
        await sendToCodex(thread, text, await peerTerminalDeps(), authorized);
        return;
      }
      const deps = localTerminalDeps();
      const live = await locate(s, true);
      if (!live) throw new Error('unavailable');
      try {
        authorized();
        // No replaceDraft or clipboard backup: the existing adapter refuses occupied composers.
        const result = await sendToTerminal(live, text, deps, {
          composer: composerFor(s.provider),
          beforeSend: authorized,
        });
        if (result.status !== 'sent') throw new Error('composer-unavailable');
      } finally {
        forgetTerminal(live.process.sessionId, deps);
      }
    },
  };
}
