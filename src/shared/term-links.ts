import { fileLink, webLink } from './links';

/**
 * What a link in the built-in terminal opens (#552): an OSC 8 hyperlink's target, a bare web
 * address or a file path printed on the screen. Web pages open in the browser, files through
 * the desktop app's guarded open (documents in their app, anything else only shown in Finder).
 * Every other scheme (codex://, vscode://, javascript:, mailto:) opens nothing.
 */
export type TermLinkTarget = { kind: 'web'; url: string } | { kind: 'file'; path: string };

/** A file path's `:line` or `:line:col` suffix (compiler and agent output), not part of the file. */
const LINE_SUFFIX = /:\d+(?::\d+)?$/;

export function termLinkTarget(raw: unknown): TermLinkTarget | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  const url = webLink(text);
  if (url) return { kind: 'web', url };
  if (/^file:/i.test(text)) {
    const path = fileLink(text);
    if (path) return { kind: 'file', path: path.replace(LINE_SUFFIX, '') };
    // file://<host>/…: only main knows this computer's name (`fileLink(raw, os.hostname())`),
    // so the URL goes as it is and main opens it only when the host is this computer.
    const host = hostOf(text);
    return host && fileLink(text, host)
      ? { kind: 'file', path: text.replace(LINE_SUFFIX, '') }
      : null;
  }
  const path = fileLink(text.replace(LINE_SUFFIX, ''));
  return path ? { kind: 'file', path } : null;
}

/** A file: URL's host when it is a plain machine name (letters, digits, dots, dashes). */
function hostOf(text: string): string | null {
  try {
    const host = new URL(text).host;
    return /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,252})$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** What a link opens, as shown on hover: the address or the path (the label may differ). */
export function termLinkLabel(target: TermLinkTarget): string {
  return target.kind === 'web' ? target.url : target.path;
}

export interface TextLink {
  /** Index of the first character in the text. */
  start: number;
  /** Index just past the last character. */
  end: number;
  /** The link as printed (what a click opens, after termLinkTarget). */
  text: string;
  /** Index just past the candidate before its trailing punctuation was left out. */
  reach: number;
}

/**
 * Web addresses and absolute (/a/b), home (~/a) and file:// paths in a line of terminal text.
 * Conservative: a link starts after a space, bracket, quote or other non-word character (never
 * inside a word, a URL or "보고서/초안"), a bare /path needs two parts (so /model, 1/2 and
 * and/or stay text), and trailing sentence punctuation is left out.
 */
const LINK_IN_TEXT =
  /(?<![\p{L}\p{N}_.~\\/-])(?:https?:\/\/[^\s"'`<>|]+|file:\/\/[^\s"'`<>|]+|~\/[^\s"'`<>|]+|\/(?![\s/])[^\s"'`<>|/]+\/[^\s"'`<>|]*)/giu;
/** Longer than any link that could open (webLink 2048, fileLink 4096): left as text. */
const MAX_LINK = 4096;
const TRAILING = new Set('.,;:!?\'"’”、。，．：；！？');
const OPENER_OF: Record<string, string> = {
  ')': '(',
  ']': '[',
  '}': '{',
  '）': '（',
  '」': '「',
  '』': '『',
};

/**
 * Drops trailing punctuation and closing brackets the link never opened ("(see /a/b)." →
 * "/a/b", "/run(1)/x" stays), in one pass from the end over counts taken once.
 */
function trimLink(link: string): string {
  const count = new Map<string, number>();
  for (const ch of link) count.set(ch, (count.get(ch) ?? 0) + 1);
  let end = link.length;
  while (end > 0) {
    const ch = link[end - 1]!;
    const opener = OPENER_OF[ch];
    if (TRAILING.has(ch)) end--;
    else if (opener && (count.get(ch) ?? 0) > (count.get(opener) ?? 0)) {
      count.set(ch, count.get(ch)! - 1);
      end--;
    } else break;
  }
  return link.slice(0, end);
}

/** The links in `text`; file paths only when `files` (a desktop app can open them). */
export function linksInText(text: string, { files = true } = {}): TextLink[] {
  const found: TextLink[] = [];
  for (const match of text.matchAll(LINK_IN_TEXT)) {
    if (match[0].length > MAX_LINK) continue;
    const raw = trimLink(match[0]);
    const target = termLinkTarget(raw);
    if (!target || (target.kind === 'file' && !files)) continue;
    // A bare path still needs two parts once its punctuation is gone ("/a/." is not one).
    if (raw.startsWith('/') && !/^\/[^/]+\/./.test(raw)) continue;
    found.push({
      start: match.index,
      end: match.index + raw.length,
      text: raw,
      reach: match.index + match[0].length,
    });
  }
  return found;
}
