import { access, constants, stat } from 'node:fs/promises';
import path from 'node:path';
import { m } from '../../src/shared/i18n/index.js';
import {
  CLAUDE_PROFILE_COMMAND,
  activeClaudeProfiles,
  type ClaudeProfile,
} from '../../src/shared/claude-profiles.js';
import type { Preferences, Provider, Session } from '../../src/shared/types.js';
import type { LaunchTarget } from './core.js';

/**
 * How a Claude profile's conversation starts (src/shared/claude-profiles.ts), for every
 * destination alike: the agent's home is the profile's folder (`CLAUDE_CONFIG_DIR`, the launch
 * adapter's `home`), and the program is the profile's launcher when it has one (resolved to an
 * absolute path like the agent's own CLI), else `claude` itself. A launcher sets its own
 * environment (a gateway, a model) and runs `claude`; the folder is set for it all the same, so
 * a launcher that leaves it out still finds the conversation.
 */
export interface ProfileLaunch {
  home: string;
  executable?: string;
}

/** `file` when it is an executable file, else undefined. */
async function executableFile(file: string): Promise<string | undefined> {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

/** The launch words of `profile`: its folder, and its launcher resolved by `binary`. */
export async function profileLaunch(
  profile: Pick<ClaudeProfile, 'root' | 'command'>,
  binary: (name: string) => Promise<string>,
): Promise<ProfileLaunch> {
  if (!path.isAbsolute(profile.root) || /[\x00-\x1f\x7f]/.test(profile.root))
    throw new Error(m().tmux.unsupported);
  const command = profile.command?.trim();
  if (!command) return { home: profile.root };
  if (!CLAUDE_PROFILE_COMMAND.test(command))
    throw new Error(m().launch.profileCommandMissing(command));
  const executable = path.isAbsolute(command)
    ? await executableFile(command)
    : await binary(command).catch(() => undefined);
  if (!executable || !path.isAbsolute(executable))
    throw new Error(m().launch.profileCommandMissing(command));
  return { home: profile.root, executable };
}

/**
 * The profile a launch runs in: a resumed or forked conversation's own, a new one's as the
 * person picked it (`profile`, Claude only). An unknown or disabled profile is refused rather
 * than started in the default folder, where the conversation is not.
 */
export function launchProfile(
  prefs: Pick<Preferences, 'claudeProfiles'> | null | undefined,
  provider: Provider,
  from: Pick<Session, 'provider' | 'profile'> | undefined,
  picked?: string,
): ClaudeProfile | undefined {
  const id = from ? (from.provider === 'claude' ? from.profile : undefined) : picked;
  if (!id || provider !== 'claude') return undefined;
  const profile = activeClaudeProfiles(prefs).find((p) => p.id === id);
  if (!profile) throw new Error(m().launch.profileOff(id));
  return profile;
}

/**
 * How a person's shell starts Claude for `profile` (a copied resume command): its launcher, or
 * `claude` with `CLAUDE_CONFIG_DIR` set to its folder; `quote` quotes one shell word.
 */
export function profileShellPrefix(
  profile: Pick<ClaudeProfile, 'root' | 'command'> | undefined,
  quote: (word: string) => string,
): string {
  if (!profile) return 'claude';
  const command = profile.command?.trim();
  // The folder is set for a launcher too, as every launch destination does (`profileLaunch`).
  const program = command && CLAUDE_PROFILE_COMMAND.test(command) ? quote(command) : 'claude';
  return `CLAUDE_CONFIG_DIR=${quote(profile.root)} ${program}`;
}

/** The target's profile fields (`home`, `executable`): none for the default folder. */
export async function withProfile(
  target: LaunchTarget,
  prefs: Pick<Preferences, 'claudeProfiles'> | null | undefined,
  binary: (name: string) => Promise<string>,
  picked?: string,
): Promise<LaunchTarget> {
  const profile = launchProfile(prefs, target.provider, target.from, picked);
  if (!profile) return target;
  return { ...target, ...(await profileLaunch(profile, binary)), profileLabel: profile.label };
}
