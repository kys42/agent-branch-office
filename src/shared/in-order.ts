/**
 * The answers to a question asked again and again (the terminal list, every few seconds and after
 * each act), kept in the order it was asked: an answer that comes after a later question's is out
 * of date, and never replaces it.
 */
export class InOrder {
  private asked = 0;
  private told = 0;

  /** Asked now. Call what it returns once the answer is here: false when a newer one came first. */
  ask(): () => boolean {
    const turn = ++this.asked;
    return () => {
      if (turn < this.told) return false;
      this.told = turn;
      return true;
    };
  }
}
