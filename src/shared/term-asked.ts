/**
 * Whom the person types for in the terminal manager (#573): the one place that says whether the
 * session shown takes the keyboard. It does only when the person asked for it: chose it, went to
 * its terminal, opened the manager on it (a notification, a card), or asked here for it to be
 * started, woken or resumed; a conversation that moved to a new session stays as asked for as it
 * was. One the manager showed by itself, since the one before is gone, does not: it is shown, and
 * the keyboard waits in the list until the person goes to it.
 *
 * Nor does any while another is on its way: chosen and not shown yet, or asked for and without a
 * session so far (`ask`). What is typed meanwhile is for that one.
 */
export class TermAsked {
  private chosen: string | null = null;
  private readonly own = new Set<string>();
  private readonly coming = new Set<object>();

  /** The session chosen last: shown, or to be once main answered. */
  get wanted() {
    return this.chosen;
  }

  /** Whether it takes the keyboard, once it is the one shown. */
  takes(session: string) {
    return this.chosen === session && this.own.has(session) && !this.coming.size;
  }

  /** Whether the person asked for it, whatever is on its way now. */
  has(session: string) {
    return this.own.has(session);
  }

  /** `session` is to be shown; `asked`: the person wanted that, not only the list. */
  choose(session: string, asked: boolean) {
    this.chosen = session;
    if (asked) this.own.add(session);
    else this.own.delete(session);
  }

  /** What is shown after all: the one chosen could not be, or the one shown is gone. */
  back(shown: string | null) {
    this.chosen = shown;
  }

  /** The person goes to this session themselves: nothing they asked for before is waited for. */
  go(session: string) {
    this.own.add(session);
    this.coming.clear();
  }

  /**
   * A session was asked for that has no id yet (a start, a wake, a resume). What it returns is
   * called once that was answered, and ends this one's waiting only, however late.
   */
  ask(): () => void {
    const one = {};
    this.coming.add(one);
    return () => void this.coming.delete(one);
  }

  /**
   * Main chose `session` here for the person: what they asked for first is there now, before its
   * own answer (that session's terminal may be ready sooner).
   */
  arrive(session: string) {
    this.own.add(session);
    if (session === this.chosen) return;
    for (const first of this.coming) {
      this.coming.delete(first);
      break;
    }
  }
}
