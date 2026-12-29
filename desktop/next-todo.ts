import { buildOfficeModel } from '../src/shared/office-model.js';
import { nextTodo, NO_BURST, todoQueue, type WalkSort } from '../src/shared/todo-walk.js';
import type { Snapshot } from '../src/shared/types.js';

/**
 * The next to-do shortcut and its command (#574): each press goes to the next colleague that needs
 * the person (`src/shared/todo-walk.ts`), or says that nobody does.
 */
export class NextTodo {
  private burst = NO_BURST;
  constructor(
    private options: {
      /** The office as last read; null before the first reading. */
      office: () => Snapshot | null;
      /** The big office list's sort. */
      sort: () => WalkSort;
      /** The session whose card has the keys now. */
      here: () => string | null;
      open: (id: string) => void;
      /** Nobody waits. `known` false: nothing was read yet, so nobody can say so. */
      nobody: (known: boolean) => void;
      now?: () => number;
    },
  ) {}

  press() {
    const { office, sort, here, open, nobody, now = Date.now } = this.options;
    const read = office();
    const at = now();
    const waiting = read ? todoQueue(buildOfficeModel(read, at), sort()) : [];
    const { next, burst } = nextTodo(this.burst, waiting, at, here());
    this.burst = burst;
    if (next) open(next.id);
    else nobody(!!read);
  }
}
