import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  IBufferRange,
  ILink,
  ILinkProvider,
  ITerminalOptions,
  Terminal as XTerm,
} from '@xterm/xterm';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { isMac } from '../lib/platform';
import { onTermFontSize, setTermFontSize, termFontSize } from '../lib/termFont';
import { activeTermPalette, onTermTheme } from '../lib/termTheme';
import { webLink } from '../shared/links';
import { pathsInText, termLinkLabel, termLinkTarget } from '../shared/term-links';
import { macTermKey, nextFontSize, shellQuotePaths, termShortcut } from '../shared/term-keys';

/**
 * Latin from a monospace font; Hangul (none of those have it) from the enlarged system faces in
 * mini-shell.css, which fill a wide character's two cells instead of leaving gaps between them.
 */
export const TERM_HANGUL_FONT = 'Agent Office Term Hangul';
export const TERM_FONT_FAMILY = `"JetBrains Mono", Menlo, Monaco, "${TERM_HANGUL_FONT}", monospace`;

/**
 * Resolves true once the Hangul face is ready, when it was not yet: xterm measures each
 * character once, and a width measured with the fallback font would stay for good.
 */
let hangulReady: Promise<boolean> | null = null;
function loadHangul(): Promise<boolean> {
  const spec = `13px "${TERM_HANGUL_FONT}"`;
  /** A Hangul syllable (U+D55C), so the face's unicode-range is the one asked for. */
  const sample = '\ud55c';
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve(false);
  if (document.fonts.check(spec, sample)) return Promise.resolve(false);
  hangulReady ??= document.fonts
    .load(spec, sample)
    .then((faces) => faces.length > 0)
    .catch(() => false);
  return hangulReady;
}

/**
 * What makes both terminal windows (MiniShellPanel, TermPanel) feel like a Mac terminal: the
 * shared xterm options, Mac editing keys (src/shared/term-keys.ts), ⌘ shortcuts, clickable web
 * links, text size, find, right-click menu and dropped files. A panel creates its xterm with
 * `termOptions`, calls `bind` once it is open, and draws `ui` inside its terminal body; every
 * byte still leaves through the panel's own `onData` → input path.
 */
export const termOptions = (scrollback: number): ITerminalOptions => ({
  fontFamily: TERM_FONT_FAMILY,
  fontSize: termFontSize(),
  lineHeight: 1.15,
  cursorBlink: true,
  scrollback,
  macOptionIsMeta: true,
  macOptionClickForcesSelection: true,
  // Unicode 11 widths (Korean, emoji) and search highlights use xterm's proposed API.
  allowProposedApi: true,
  // Settings › 터미널 테마; bind() follows a change live.
  theme: { ...activeTermPalette().xterm },
});

/** Find highlights that keep the text readable on a dark or a light terminal. */
const SEARCH_DECORATIONS = {
  dark: {
    matchBackground: '#5c4d1a',
    matchOverviewRuler: '#a08a3c',
    activeMatchBackground: '#c58a00',
    activeMatchColorOverviewRuler: '#ffcc00',
  },
  light: {
    matchBackground: '#fde68a',
    matchOverviewRuler: '#d4a72c',
    activeMatchBackground: '#fbbf24',
    activeMatchColorOverviewRuler: '#b7791f',
  },
};

/** A web link opens in the browser through the window's guarded `window.open` (main's handler). */
const openWeb = (uri: string) => {
  const link = webLink(uri);
  if (link) window.open(link, '_blank', 'noopener,noreferrer');
};

/**
 * A link's target (#552): a web page through `openWeb`, a file through the desktop app's guarded
 * open (documents in their app — .html in the browser — anything else only shown in Finder).
 * Other schemes open nothing; in a plain browser (no desktop app) a file opens nothing either.
 */
const openTermLink = (text: string) => {
  const target = termLinkTarget(text);
  if (target?.kind === 'web') openWeb(target.url);
  else if (target?.kind === 'file') void api.openFile?.(target.path).catch(() => undefined);
};

/**
 * The openable link under the pointer and its cells, kept by every link's hover/leave so a
 * ⌘-click can claim it once the cell under the pointer is checked to still be inside it.
 */
interface Hovered {
  text: string;
  range: IBufferRange;
}
interface LinkHover {
  hover(event: MouseEvent, text: string, range: IBufferRange): void;
  leave(event: MouseEvent, text: string): void;
}
const inRange = (range: IBufferRange, x: number, y: number) =>
  (y > range.start.y || (y === range.start.y && x >= range.start.x)) &&
  (y < range.end.y || (y === range.end.y && x <= range.end.x));

/** The buffer cell (1-based, as link ranges count) under a mouse event, or null outside. */
function cellAt(term: XTerm, e: MouseEvent): { x: number; y: number } | null {
  const screen = term.element?.querySelector('.xterm-screen');
  if (!screen || !term.cols || !term.rows) return null;
  const box = screen.getBoundingClientRect();
  const col = Math.floor(((e.clientX - box.left) / box.width) * term.cols);
  const row = Math.floor(((e.clientY - box.top) / box.height) * term.rows);
  if (col < 0 || row < 0 || col >= term.cols || row >= term.rows) return null;
  return { x: col + 1, y: row + 1 + term.buffer.active.viewportY };
}

/** At most this many soft-wrapped rows are read as one line when looking for a path. */
const MAX_WRAPPED_ROWS = 32;

/**
 * File paths printed on the screen (/Users/…, ~/…, file://…) as links. A path soft-wrapped onto
 * the next rows is one link; wide characters (Korean) take their two cells.
 */
function pathLinks(term: XTerm, opens: ILink['activate'], track: LinkHover): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const buffer = term.buffer.active;
      let first = y - 1;
      while (first > 0 && y - 1 - first < MAX_WRAPPED_ROWS && buffer.getLine(first)?.isWrapped)
        first--;
      let text = '';
      /** For each UTF-16 unit of `text`: its cell (0-based x, row) and the cell's width. */
      const cells: { x: number; row: number; width: number }[] = [];
      for (let row = first; row < first + MAX_WRAPPED_ROWS; row++) {
        const line = buffer.getLine(row);
        if (!line || (row > first && !line.isWrapped)) break;
        // A wide character that did not fit the row's last cell moved to the next row and left
        // that cell empty: padding, not a space inside the path. A real space stays.
        const next = buffer.getLine(row + 1);
        const padded = !!next?.isWrapped && next.getCell(0)?.getWidth() === 2;
        for (let x = 0; x < line.length; x++) {
          const cell = line.getCell(x);
          const width = cell?.getWidth() ?? 1;
          if (!cell || width === 0) continue;
          if (padded && x === line.length - 1 && cell.getChars() === '') continue;
          const chars = cell.getChars() || ' ';
          text += chars;
          for (let i = 0; i < chars.length; i++) cells.push({ x, row, width });
        }
      }
      const links: ILink[] = [];
      for (const found of pathsInText(text)) {
        const start = cells[found.start];
        const end = cells[found.end - 1];
        if (!start || !end || start.row > y - 1 || end.row < y - 1) continue;
        const range = {
          start: { x: start.x + 1, y: start.row + 1 },
          end: { x: end.x + end.width, y: end.row + 1 },
        };
        links.push({
          text: found.text,
          range,
          activate: opens,
          hover: (e, text) => track.hover(e, text, range),
          leave: track.leave,
        });
      }
      callback(links.length ? links : undefined);
    },
  };
}

interface Live {
  term: XTerm;
  search: SearchAddon;
}
type Menu = { x: number; y: number; selection: boolean };

export function useTermChrome(): {
  bind: (term: XTerm, refit: () => void) => () => void;
  ui: ReactNode;
} {
  const { t } = useI18n();
  const v = t.shell.view;
  const live = useRef<Live | null>(null);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ index: number; count: number } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [fontNote, setFontNote] = useState(0);
  /** Where the link under the pointer goes, shown at the terminal's foot. */
  const [linkTip, setLinkTip] = useState<string | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  /** The query highlighted right now ('' when the find bar is closed), for a theme change. */
  const highlighted = useRef('');
  useEffect(() => {
    highlighted.current = finding ? query : '';
  }, [finding, query]);

  const bind = useCallback((term: XTerm, refit: () => void) => {
    const search = new SearchAddon();
    term.loadAddon(search);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    // ⌘-click opens a link on a Mac (as in Terminal and iTerm2), so a plain click still selects.
    // Links: bare web addresses, OSC 8 hyperlinks (any scheme reaches termLinkTarget, which
    // opens only web pages and files) and file paths on the screen.
    let hovered: Hovered | null = null;
    // Only links that open something are tracked: a ⌘-click on any other (codex://, vscode://)
    // stays the program's. The destination shows while the pointer is on the link, so a label
    // that says one thing and points at another is seen before the click.
    const track: LinkHover = {
      hover: (_e, text, range) => {
        const target = termLinkTarget(text);
        if (!target) return;
        hovered = { text, range };
        setLinkTip(termLinkLabel(target));
      },
      leave: (_e, text) => {
        if (hovered?.text !== text) return;
        hovered = null;
        setLinkTip(null);
      },
    };
    const opens = (event: MouseEvent, text: string) =>
      event.button === 0 && (!isMac || event.metaKey) && openTermLink(text);
    term.loadAddon(new WebLinksAddon(opens, track));
    term.options.linkHandler = { activate: opens, allowNonHttpProtocols: true, ...track };
    // A path opens only through the desktop app: a plain browser has nothing to open it with.
    const paths = api.openFile ? term.registerLinkProvider(pathLinks(term, opens, track)) : null;
    live.current = { term, search };
    const results = search.onDidChangeResults((r) =>
      setResult({ index: r.resultIndex, count: r.resultCount }),
    );

    const applyFont = () => {
      const size = termFontSize();
      if (term.options.fontSize === size) return;
      term.options.fontSize = size;
      refit();
    };
    const offFont = onTermFontSize(applyFont);
    const offTheme = onTermTheme(() => {
      const palette = activeTermPalette();
      term.options.theme = { ...palette.xterm };
      // The find highlights keep the colours they were made with: redraw them for this tone.
      const text = highlighted.current;
      if (!text) return;
      search.clearDecorations();
      search.findNext(text, {
        decorations: SEARCH_DECORATIONS[palette.tone],
        incremental: true,
      });
    });
    // The Hangul face arrived after this terminal opened: measure again with it.
    let bound = true;
    void loadHangul().then((loaded) => {
      if (!bound || !loaded) return;
      const family = term.options.fontFamily ?? TERM_FONT_FAMILY;
      term.options.fontFamily = `${family}, monospace`;
      term.options.fontFamily = family;
      refit();
    });

    term.attachCustomKeyEventHandler((e) => {
      if (!isMac || e.type !== 'keydown') return true;
      const seq = macTermKey(e);
      if (seq !== null) {
        e.preventDefault();
        // Through xterm's own input event: the panel's onData sends it like a typed key.
        term.input(seq, true);
        return false;
      }
      const shortcut = termShortcut(e);
      switch (shortcut) {
        case null:
          return true;
        // The app menu's Copy and Paste reach xterm's own copy and paste handlers (a selection
        // copied, a paste bracketed): xterm only has to not type anything. ⌘C with nothing
        // selected copies nothing and never becomes ^C.
        case 'copy':
        case 'paste':
          return false;
        case 'find':
          e.preventDefault();
          setFinding(true);
          setTimeout(() => findInput.current?.select(), 0);
          return false;
        case 'select-all':
          e.preventDefault();
          term.selectAll();
          return false;
        default:
          e.preventDefault();
          setTermFontSize(nextFontSize(termFontSize(), shortcut));
          setFontNote(Date.now());
          return false;
      }
    });

    const host = term.element;
    const onMenu = (e: MouseEvent) => {
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, selection: term.hasSelection() });
    };
    const dropped = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (e: DragEvent) => {
      if (!dropped(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (e: DragEvent) => {
      if (!dropped(e)) return;
      e.preventDefault();
      const pathOf = api.termView?.pathForFile;
      if (!pathOf) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      const text = shellQuotePaths(
        files.map((f) => {
          try {
            return pathOf(f);
          } catch {
            return '';
          }
        }),
      );
      if (!text) return;
      term.paste(text);
      term.focus();
    };
    // A ⌘-click on a link is the link's alone. Programs that track the mouse (Codex, vim) would
    // otherwise get the click too: xterm reports a mousedown to them from its own listener on
    // this element, whatever the ⌘ key. Caught first (capture) and stopped, it reaches neither
    // xterm's mouse report and selection nor its link layer, so the release opens the link here.
    // The hovered link must still cover the cell under the pointer (the screen may have moved
    // since its hover).
    const linkUnder = (e: MouseEvent) => {
      const cell = hovered && cellAt(term, e);
      return hovered && cell && inRange(hovered.range, cell.x, cell.y) ? hovered : null;
    };
    let pressed: Hovered | null = null;
    const onLinkDown = (e: MouseEvent) => {
      pressed = null;
      if (!isMac || !e.metaKey || e.button !== 0) return;
      pressed = linkUnder(e);
      if (!pressed) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onLinkUp = (e: MouseEvent) => {
      if (!pressed || e.button !== 0) return;
      const link = pressed;
      pressed = null;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (linkUnder(e)?.text === link.text) openTermLink(link.text);
    };
    host?.addEventListener('mousedown', onLinkDown, true);
    host?.addEventListener('mouseup', onLinkUp, true);
    host?.addEventListener('contextmenu', onMenu);
    host?.addEventListener('dragover', onDragOver);
    host?.addEventListener('drop', onDrop);
    return () => {
      bound = false;
      host?.removeEventListener('mousedown', onLinkDown, true);
      host?.removeEventListener('mouseup', onLinkUp, true);
      paths?.dispose();
      setLinkTip(null);
      host?.removeEventListener('contextmenu', onMenu);
      host?.removeEventListener('dragover', onDragOver);
      host?.removeEventListener('drop', onDrop);
      offFont();
      offTheme();
      results.dispose();
      if (live.current?.term === term) live.current = null;
      setFinding(false);
      setMenu(null);
      setResult(null);
    };
  }, []);

  const find = (backward: boolean, text = query) => {
    const l = live.current;
    if (!l) return;
    if (!text) {
      l.search.clearDecorations();
      setResult(null);
      return;
    }
    const options = { decorations: SEARCH_DECORATIONS[activeTermPalette().tone] };
    if (backward) l.search.findPrevious(text, options);
    else l.search.findNext(text, { ...options, incremental: true });
  };
  const closeFind = () => {
    setFinding(false);
    setResult(null);
    live.current?.search.clearDecorations();
    live.current?.term.focus();
  };

  // The menu closes on any click elsewhere, Escape or the window losing focus.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Escape only dismisses the menu: it must not reach xterm and the running program.
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', key, true);
    };
  }, [menu]);
  useEffect(() => {
    if (!fontNote) return;
    const timer = setTimeout(() => setFontNote(0), 1200);
    return () => clearTimeout(timer);
  }, [fontNote]);

  const act = (f: (term: XTerm) => void) => {
    const term = live.current?.term;
    setMenu(null);
    if (!term) return;
    term.focus();
    f(term);
  };
  const paste = api.termView?.paste;
  const ui = (
    <>
      {finding && (
        <div className="term-find" role="search">
          <input
            ref={findInput}
            autoFocus
            value={query}
            placeholder={v.findPlaceholder}
            aria-label={v.find}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              find(false, e.target.value);
            }}
            // Capture phase: the panel stops terminal keys from bubbling to the page's shortcuts,
            // which also keeps them from React's bubbling handlers.
            onKeyDownCapture={(e) => {
              // Composing Korean: Enter finishes the syllable, not a search step.
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                find(e.shiftKey);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeFind();
              }
            }}
          />
          <span className="term-find-count" aria-live="polite">
            {query && result
              ? result.count
                ? v.matches(result.index, result.count)
                : v.noMatch
              : ''}
          </span>
          <button
            type="button"
            aria-label={v.findPrev}
            title={v.findPrev}
            onClick={() => find(true)}
          >
            <ChevronUp size={13} />
          </button>
          <button
            type="button"
            aria-label={v.findNext}
            title={v.findNext}
            onClick={() => find(false)}
          >
            <ChevronDown size={13} />
          </button>
          <button type="button" aria-label={v.findClose} title={v.findClose} onClick={closeFind}>
            <X size={13} />
          </button>
        </div>
      )}
      {linkTip && (
        <p className="term-link-tip" role="status" title={linkTip}>
          {linkTip}
        </p>
      )}
      {fontNote > 0 && (
        <p className="term-font-note" role="status">
          {v.fontSize(termFontSize())}
        </p>
      )}
      {menu && (
        <div
          className="term-menu"
          role="menu"
          style={{
            left: Math.min(menu.x, window.innerWidth - 168),
            top: Math.min(menu.y, window.innerHeight - 140),
          }}
          // Clicks inside keep the terminal's keyboard focus (copy reads its selection).
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={!menu.selection}
            onClick={() => act(() => document.execCommand('copy'))}
          >
            {v.copy}
          </button>
          {paste && (
            <button
              type="button"
              role="menuitem"
              onClick={() => act(() => void paste().catch(() => {}))}
            >
              {v.paste}
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => act((term) => term.selectAll())}>
            {v.selectAll}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!menu.selection}
            onClick={() => act((term) => term.clearSelection())}
          >
            {v.clearSelection}
          </button>
        </div>
      )}
    </>
  );
  return { bind, ui };
}
