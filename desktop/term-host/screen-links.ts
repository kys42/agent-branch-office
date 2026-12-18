import type { IBuffer, IBufferCell, IBufferLine, Terminal } from '@xterm/headless';

/**
 * OSC 8 hyperlinks kept through a restored screen (#552). `SerializeAddon` writes each cell's
 * text and colours but drops its hyperlink, so a link a program printed (Codex's "HTML 리포트
 * 열기") died on every reattach, window reopen or resync. For one serialization the serializer
 * is given a view of the terminal whose cells carry the OSC 8 opener before the first character
 * of each link run on a row and the closer after its last one. Runs are counted over the cells
 * that write a character (an empty cell writes nothing, so it can carry neither), so every
 * opener has its closer on the same row. Widths and colours are the real cell's: the layout
 * is the serializer's own.
 *
 * A cell's link is xterm internal state (`CellData.extended.urlId`, `_oscLinkService`): without
 * it (another xterm build), or with no link ever printed, the real terminal is serialized.
 */

interface LinkData {
  id?: string;
  uri: string;
}
type Cell = IBufferCell & {
  extended?: { urlId?: number };
  hasExtendedAttrs(): number | boolean;
};
interface Core {
  _oscLinkService?: {
    getLinkData(id: number): LinkData | undefined;
    _dataByLinkId?: Map<number, unknown>;
  };
  _inputHandler?: { _curAttrData?: Cell };
}
/** A serializer cell: a real cell whose text carries the link sequences set as it is loaded. */
type Decorated = Cell & { linkBefore?: string; linkAfter?: string };

const CLOSE = '\x1b]8;;\x07';
const urlIdOf = (cell: Cell) => (cell.hasExtendedAttrs() ? (cell.extended?.urlId ?? 0) : 0);
const coreOf = (terminal: Terminal) => (terminal as unknown as { _core?: Core })._core;

/** The OSC 8 opener for a link, or '' when its URI or id can't be written back safely. */
function opener(core: Core | undefined, id: number): string {
  const link = id ? core?._oscLinkService?.getLinkData(id) : undefined;
  if (!link || link.uri.length > 4096 || /[\x00-\x1f\x7f]/.test(link.uri)) return '';
  const param = link.id && /^[\x21-\x7e]{1,256}$/.test(link.id) && !/[;:=]/.test(link.id);
  return `\x1b]8;${param ? `id=${link.id}` : ''};${link.uri}\x07`;
}

/**
 * The link the program left open (an OSC 8 not yet closed when the snapshot is taken): reopened
 * after the restored screen, like its modes, so the rest of its output stays linked.
 */
export function openLinkSequence(terminal: Terminal): string {
  const core = coreOf(terminal);
  const attr = core?._inputHandler?._curAttrData;
  return attr && typeof attr.hasExtendedAttrs === 'function' ? opener(core, urlIdOf(attr)) : '';
}

/**
 * Link sequences one serialization may add (each run carries its whole URI). Past this the
 * view gives up (`LinkBudgetExceeded`) as the rows are read, before the serializer has built a
 * large string, and the screen is serialized without links.
 */
export const LINK_BUDGET_BYTES = 1024 * 1024;
export class LinkBudgetExceeded extends Error {}

/** The terminal as the serializer should see it for one serialization (see above). */
export function linkedTerminal(terminal: Terminal, budget = LINK_BUDGET_BYTES): Terminal {
  /** Bytes of link sequences this serialization adds, as encoded (UTF-8, like the frame). */
  let spent = 0;
  /** Each link's opener and the bytes a run of it adds, made once per serialization. */
  const openers = new Map<number, { open: string; bytes: number }>();
  const openerOf = (id: number) => {
    const open = opener(core, id);
    const link = { open, bytes: open ? Buffer.byteLength(open) + CLOSE.length : 0 };
    openers.set(id, link);
    return link;
  };
  const core = coreOf(terminal);
  const service = core?._oscLinkService;
  if (!service || service._dataByLinkId?.size === 0) return terminal;

  const decorated = (cell: IBufferCell): IBufferCell => {
    const own = Object.getPrototypeOf(cell) as IBufferCell;
    (cell as Decorated).getChars = function (this: Decorated) {
      const chars = own.getChars.call(this);
      return chars ? (this.linkBefore ?? '') + chars + (this.linkAfter ?? '') : chars;
    };
    return cell;
  };

  const linkedLine = (buffer: IBuffer, line: IBufferLine | undefined) => {
    if (!line) return line;
    // The cells that write a character, with their link: the runs are made of these.
    const scratch = buffer.getNullCell() as Cell;
    const shown: { x: number; id: number }[] = [];
    for (let x = 0; x < line.length; x++) {
      line.getCell(x, scratch);
      if (scratch.getWidth() > 0 && scratch.getChars() !== '')
        shown.push({ x, id: urlIdOf(scratch) });
    }
    const before = new Map<number, string>();
    const after = new Map<number, string>();
    shown.forEach(({ x, id }, i) => {
      if (!id) return;
      const link = openers.get(id) ?? openerOf(id);
      if (!link.open) return;
      if (shown[i - 1]?.id !== id) {
        before.set(x, link.open);
        spent += link.bytes;
      }
      if (shown[i + 1]?.id !== id) after.set(x, CLOSE);
    });
    if (spent > budget) throw new LinkBudgetExceeded();
    const view = Object.create(line) as IBufferLine;
    view.getCell = (x: number, cell?: IBufferCell) => {
      const loaded = line.getCell(x, cell);
      // Set on every load, links or not: the serializer reuses its cells across rows.
      if (cell) {
        (cell as Decorated).linkBefore = before.get(x);
        (cell as Decorated).linkAfter = after.get(x);
      }
      return loaded;
    };
    return view;
  };

  const linkedBuffer = (buffer: IBuffer): IBuffer => {
    /** Each row read once per serialization (the serializer asks for a row several times). */
    const rows = new Map<number, IBufferLine | undefined>();
    const view = Object.create(buffer) as IBuffer;
    view.getNullCell = () => decorated(buffer.getNullCell());
    view.getLine = (y: number) => {
      if (!rows.has(y)) rows.set(y, linkedLine(buffer, buffer.getLine(y)));
      return rows.get(y);
    };
    return view;
  };

  const buffers = terminal.buffer;
  const normal = linkedBuffer(buffers.normal);
  const alternate = linkedBuffer(buffers.alternate);
  const namespace = {
    get active() {
      return buffers.active.type === 'alternate' ? alternate : normal;
    },
    normal,
    alternate,
  };
  const view = Object.create(terminal) as Terminal;
  Object.defineProperty(view, 'buffer', { value: namespace });
  return view;
}
