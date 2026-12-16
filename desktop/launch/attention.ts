/**
 * A launch nobody is watching (`LaunchTarget.unattended`, #528's resume of a restart's sessions)
 * that would need the person (a dialog before it starts, a conversation that may be open
 * elsewhere): refused without asking, so the caller can count it apart and leave it to them.
 */
export class LaunchAttentionError extends Error {}

/**
 * A launch nobody watches that is no longer wanted when its turn comes
 * (`LaunchTarget.stillWanted`: its row closed, the settings changed): nothing was started.
 */
export class LaunchWithdrawnError extends Error {}
