import type { IBuffer, IBufferCell, IBufferLine, Terminal } from '@xterm/headless';

/**
 * OSC 8 hyperlinks kept through a restored screen (#552). `SerializeAddon` writes each cell's
 * text and colours but drops its hyperlink, so a link a program printed (Codex's "HTML 리포트
 * 열기") died on every reattach, window reopen or resync. The serializer is given this view
 * of the terminal instead: a cell that starts a link run on its row carries the OSC 8 opener
 * before its text, the run's last cell the closer after it. Widths and colours are the real
 * cell's, so the serializer's layout is unchanged.
 *
 * The link of a cell is xterm internal state (`CellData.extended.urlId`, `_oscLinkService`):
 * without it (another xterm build) the screen is serialized as before, without links.
 */

interface LinkData {
  id?: string;
  uri: string;
}
interface Internals {
  _core?: { _oscLinkService?: { getLinkData(id: number): LinkData | undefined } };
}
type RawCell = IBufferCell & { extended?: { urlId?: number }; hasExtendedAttrs(): boolean };

/** A URI that can be written back inside OSC 8 (no control characters, bounded). */
const writable = (uri: string) => uri.length <= 4096 && !/[\x00-\x1f\x7f]/.test(uri);
const OPEN = (link: LinkData) =>
  `\x1b]8;${link.id && writable(link.id) && !/[;:=]/.test(link.id) ? `id=${link.id}` : ''};${link.uri}\x07`;
const CLOSE = '\x1b]8;;\x07';

export function linkedTerminal(terminal: Terminal): Terminal {
  const links = (terminal as unknown as Internals)._core?._oscLinkService;
  if (!links) return terminal;

  /** What the serializer's cells show beyond their text: set as each one is loaded. */
  const extra = new WeakMap<object, { before: string; after: string }>();
  const raw = new WeakMap<object, IBufferCell>();
  const wrap = (cell: IBufferCell): IBufferCell => {
    const view = new Proxy(cell, {
      get(target, key) {
        if (key === 'getChars')
          return () => {
            const e = extra.get(view);
            const chars = target.getChars();
            return e && chars ? e.before + chars + e.after : chars;
          };
        const value = Reflect.get(target, key, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    raw.set(view, cell);
    return view;
  };

  const linkedLine = (buffer: IBuffer, line: IBufferLine): IBufferLine => {
    /** Each cell's link (0: none), read once per line; placeholder cells take the previous. */
    let ids: number[] | null = null;
    const linkIds = () => {
      if (ids) return ids;
      const scratch = buffer.getNullCell() as RawCell;
      ids = [];
      for (let x = 0; x < line.length; x++) {
        line.getCell(x, scratch);
        ids.push(
          scratch.getWidth() === 0
            ? (ids[x - 1] ?? 0)
            : scratch.hasExtendedAttrs()
              ? (scratch.extended?.urlId ?? 0)
              : 0,
        );
      }
      return ids;
    };
    return new Proxy(line, {
      get(target, key) {
        if (key !== 'getCell') {
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        }
        return (x: number, cell?: IBufferCell) => {
          const inner = cell ? raw.get(cell) : undefined;
          const loaded = target.getCell(x, inner ?? cell);
          if (!loaded || !cell || !inner) return loaded;
          const row = linkIds();
          const id = row[x] ?? 0;
          const link = id ? links.getLinkData(id) : undefined;
          let before = '';
          let after = '';
          if (link && writable(link.uri)) {
            if ((row[x - 1] ?? 0) !== id) before = OPEN(link);
            // The run's last cell: the next one that is not this character's placeholder.
            if ((row[x + Math.max(1, loaded.getWidth())] ?? 0) !== id) after = CLOSE;
          }
          extra.set(cell, { before, after });
          return cell;
        };
      },
    });
  };

  const linkedBuffer = (buffer: IBuffer): IBuffer =>
    new Proxy(buffer, {
      get(target, key) {
        if (key === 'getNullCell') return () => wrap(target.getNullCell());
        if (key === 'getLine')
          return (y: number) => {
            const line = target.getLine(y);
            return line && linkedLine(target, line);
          };
        const value = Reflect.get(target, key, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  const buffers = terminal.buffer;
  const namespace = {
    get active() {
      return linkedBuffer(buffers.active);
    },
    get normal() {
      return linkedBuffer(buffers.normal);
    },
    get alternate() {
      return linkedBuffer(buffers.alternate);
    },
  };
  return new Proxy(terminal, {
    get(target, key) {
      if (key === 'buffer') return namespace;
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
