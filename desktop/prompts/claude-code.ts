import os from 'node:os';
import path from 'node:path';
import type { DialogChoice, InputRequest, PromptSubject } from '../../src/shared/types.js';
import { inputRequest } from '../../server/adapters/requests.js';
import { cells, drawn, type Screen } from '../composer/screen.js';
import { readPrompt } from '../composer/claude-code.js';
import { drawnMarkdown } from './claude-markdown.js';
import {
  answerForm,
  asWritten,
  formShows,
  hasPreview,
  readForm,
  recordedAnswers,
} from './claude-question.js';
import type {
  AnswerOutcome,
  Asked,
  Dialog,
  DialogRow,
  DialogState,
  Identified,
  OpenCall,
  PlanShows,
  PromptChoice,
  PromptHost,
  PromptKey,
  NoText,
} from './types.js';

/*
 * Claude Code's dialogs, as drawn by 2.1.296 (measured in tmux, docs/development/TERMINAL.md):
 *
 *   question   ─── rule ───            plan        ─── rule ───
 *              ←  ☐ Color  ☐ Size  ✔ Submit  →     Claude has written up a plan … proceed?
 *              Pick a color                         ❯ 1. Yes, and use auto mode
 *              ❯ 1. Red                               2. Yes, manually approve edits
 *                   description                       3. Tell Claude what to change
 *                2. Green                                shift+tab to approve with this feedback
 *                4. Type something.                 ctrl+g to edit in … · ~/.claude/plans/x.md
 *              ─── rule ───
 *                5. Chat about this    permission  ─── rule ───
 *              Enter to select · …                   Bash command / Create file
 *                                                    <command or file>
 *   review     Review your answers                   Do you want to proceed?
 *               ● Pick a color                       ❯ 1. Yes
 *                 → Green                              2. Yes, and don't ask again for …
 *              Ready to submit your answers?           3. No
 *              ❯ 1. Submit answers                   Esc to cancel · Tab to amend
 *                2. Cancel
 *
 * Plans and permission prompts (measured): ↑/↓ move the `❯` marker (wrapping at the ends, never
 * needed here); Enter picks the row. Never pressed there: digits (pick *and* submit in one key),
 * Tab (amends a permission's Yes into a text row), Esc (cancels the whole tool call), Ctrl+C/D.
 *
 * Question forms (AskUserQuestion, and its review) are answered by claude-question.ts: keys in
 * the call's own order (a digit per pick, → after a multi-select question, the review's Submit
 * digit), the screen read only as a guard (2.1.348 draws `Ask  header ✔ …` instead of the chips
 * above; the drawings above are 2.1.296's). "Cancel" ends the tool call: never used. "Chat about
 * this" ends it too, and is chosen only when the person asks for exactly that (`chat`).
 *
 * The plan dialog of 2.1.316 (read from its bundle, ExitPlanMode's options builder): an optional
 * "Yes, clear context (N% used) and …" row, then one of "Yes, and switch to BYPASS PERMISSIONS
 * … for this session" / "Yes, and use auto mode" / "Yes, auto-accept edits", then always "Yes,
 * manually approve edits", then "No, keep planning" (a text row; hint "shift+tab to approve with
 * this feedback"). A plan too long to show withholds every Yes. Only "Yes, manually approve
 * edits" is offered here: every other Yes keeps applying (a mode) or clears the context. *
 * The preview layout of 2.1.322 (read from its bundle, AskUserQuestion's `uZ`): a single-select
 * question whose options carry `preview` (never a multi-select one) is drawn side by side, the
 * options in a column 30 cells wide, a 4-cell gap, then the preview box (`┌─┐ │ … │ └─┘`, cut
 * with `…` and `├─── ✂ ─── N lines hidden ─┤`) with `Notes:` under it. No description, no
 * "Type something." row: `n` types notes instead (sent with the answer). "Chat about this" sits
 * below the inner rule without a number:
 *
 *   ───────────────────────────────────────
 *   ←  ☐ Where  ☐ How  ☐ Branch  ✔ Submit  →
 *
 *   Where should the demo go?
 *
 *   ❯ 1. Add a page to the       ┌────────────┐
 *       catalog (Recommended)    │ preview    │
 *     2. Standalone demo         └────────────┘
 *
 *                                Notes: press n to add notes
 *
 *   ───────────────────────────────────────
 *     Chat about this
 *
 *   Enter to select · ↑/↓ to navigate · n to add notes · Tab to switch questions · Esc to cancel
 *
 * Its keys: a digit only moves the marker there, Enter picks the option, `n` opens the notes
 * (every key then types), Tab/→ and ← switch questions; Enter on "Chat about this" answers the
 * call with a refusal and the answers and notes so far. 2.1.348 refuses `preview` in the call's
 * input. A question with previews is therefore never answered from here (`declines`): the card
 * says to answer it in the terminal. 2.1.296's numbered "Chat about this" is not offered either.
 *
 * Claude Code may also draw a plugin pane at the right of the screen, behind a `│` divider in
 * one column on every row: it is cut off before anything is read (`withoutSidePane`).
 */

/** A numbered row: `❯ 1. Red`, `  2. Green`, ` ❯ 1. Yes`, `   ❯ 1. Yes, and use auto mode`. */
const ROW = /^(\s*)(❯\s+)?(\d{1,2})\.\s+(.*)$/;
/** A horizontal rule, full width or indented (the plan dialog draws its own). */
const RULE = /^\s*─{8,}/;
/** The multi-select "Submit" row ("Next" when another question follows) has no number. */
const SUBMIT = /^\s*(❯)?\s*(?:Submit|Next)$/;
const CHECKBOX = /^\[([ ✔✓x])\]\s+(.*)$/;
/** The plan's text row: "Tell Claude what to change" (2.1.296), "No, keep planning" (2.1.316). */
const PLAN_TEXT_ROW = /^(?:Tell Claude what to change|No, keep planning)/i;
const PLAN_TEXT_HINT = /shift\+tab to approve with this feedback/i;
const indent = (line: string) => line.length - line.trimStart().length;
/** Lines of a question drawn with a left border (`│ `) read without it. */
const unborder = (line: string) => line.replace(/^\s*│\s?/, '');

/** Agent text as the dialog draws it: markdown marks and spacing never decide a match. */
const plain = (text: string) => drawn(text.replace(/[*_`#>|~]/g, ''));

interface Block {
  start: number;
  end: number;
  col: number;
}

/** The dialog's rows: the last run of numbered rows on screen, with their description lines. */
function rowBlock(lines: string[]): Block | null {
  // The last row sits right above the footer: look at the bottom few drawn lines only.
  let last = -1;
  let seen = 0;
  for (let i = lines.length - 1; i >= 0 && seen < 10; i--) {
    if (!lines[i].trim()) continue;
    seen++;
    if (ROW.test(lines[i])) {
      last = i;
      break;
    }
  }
  if (last < 0) return null;
  const m = ROW.exec(lines[last])!;
  const col = m[1].length + (m[2]?.length ?? 0);
  let start = last;
  for (let i = last - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.trim() || RULE.test(line) || SUBMIT.test(line)) continue;
    const row = ROW.exec(line);
    if (row && row[1].length + (row[2]?.length ?? 0) === col) {
      start = i;
      continue;
    }
    if (indent(line) > col) continue;
    break;
  }
  let end = last;
  while (end + 1 < lines.length && (!lines[end + 1].trim() || indent(lines[end + 1]) > col)) end++;
  while (end > last && !lines[end].trim()) end--;
  return { start, end, col };
}

function parseRows(
  lines: string[],
  block: Block,
  span: (row: number) => number = (row) => lines[row]?.length ?? 0,
): { rows: DialogRow[]; submit?: { cursor: boolean } } {
  const rows: DialogRow[] = [];
  let submit: { cursor: boolean } | undefined;
  let aside = false;
  const width = Math.max(...lines.map((_, row) => span(row)));
  for (let i = block.start; i <= block.end; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (RULE.test(line)) {
      // Rows below the inner rule ("Chat about this") are no answers.
      if (rows.length) aside = true;
      continue;
    }
    const s = SUBMIT.exec(line);
    if (s && indent(line.replace('❯', ' ')) > block.col) {
      submit = { cursor: !!s[1] };
      continue;
    }
    const m = ROW.exec(line);
    if (m && m[1].length + (m[2]?.length ?? 0) === block.col) {
      const box = CHECKBOX.exec(m[4]);
      rows.push({
        number: Number(m[3]),
        label: (box ? box[2] : m[4]).trim(),
        description: '',
        cursor: !!m[2],
        ...(box ? { checked: box[1] !== ' ' } : {}),
        ...(aside ? { aside: true } : {}),
      });
      continue;
    }
    const row = rows.at(-1);
    if (row) {
      row.description = row.description ? `${row.description}\n${line.trim()}` : line.trim();
      // A label cut at the pane's edge goes on without a space (a long path breaks mid-word).
      const cut = span(i - 1) >= width - 1;
      row.wrapped = `${row.wrapped ?? row.label}${cut ? '' : ' '}${line.trim()}`;
    }
  }
  return { rows, ...(submit ? { submit } : {}) };
}

/** Choice rows have no descriptions: what is under them is the rest of a long label. */
const unwrap = (row: DialogRow): DialogRow =>
  row.wrapped ? { ...row, label: row.wrapped, description: '' } : row;

const FENCE = /^\s*╌{8,}\s*$/;

/**
 * The first fenced block's text. A long line wraps at the fence's width behind a faint `│ `
 * border, mid-word when it must: a line that fills the width goes on without a break.
 */
function fenced(
  head: string[],
  span: (i: number) => number = (i) => head[i].length,
): { before: string[]; text: string | null } {
  const open = head.findIndex((line) => FENCE.test(line));
  const close = open < 0 ? -1 : head.findIndex((line, i) => i > open && FENCE.test(line));
  if (open < 0 || close < 0) return { before: head, text: null };
  const width = span(open);
  let text = '';
  for (let i = open + 1; i < close; i++) {
    const content = head[i].replace(/^\s*(?:│\s?)?/, '');
    text += content;
    if (i < close - 1) text += span(i) >= width - 1 ? '' : '\n';
  }
  return { before: head.slice(0, open), text };
}

/**
 * The plan as far as the screen shows it, from the lines above the question's rule. The plan
 * sits in a `╌` box under "Here is Claude's plan:". A plan taller than the screen is cut: the
 * fullscreen renderer (2.1.316: a scroll box sized to fit, at its top) shows its start and never
 * the closing `╌`; the main-screen renderer scrolls the terminal, leaving only the end and the
 * closing `╌`. With both edges gone nothing of the plan is read.
 */
function planOnScreen(above: string[]): { plan: string; shows: PlanShows } {
  const from = above.findLastIndex((line) => /Here is Claude's plan:/.test(line));
  const fences = above
    .map((line, i) => (i > from && FENCE.test(line) ? i : -1))
    .filter((i) => i >= 0);
  const text = (start: number, end: number) =>
    above
      .slice(start, end)
      .map((line) => line.trim())
      .join('\n')
      .trim();
  if (from >= 0 && fences.length >= 2)
    return { plan: text(fences[0] + 1, fences[1]), shows: 'all' };
  if (from >= 0 && fences.length === 1)
    return { plan: text(fences[0] + 1, above.length), shows: 'start' };
  if (from < 0 && fences.length === 1) return { plan: text(0, fences[0]), shows: 'end' };
  return { plan: '', shows: 'all' };
}

/**
 * The plan file the footer names (`ctrl+g to edit in … · ~/.claude/plans/<name>.md`). A narrow
 * pane wraps the footer, mid-path when it must: the path is read across its lines.
 */
function planFileIn(foot: string[]): string | undefined {
  return foot
    .join('\n')
    .split(/\s·\s/)
    .map((part) => part.replace(/\s+/g, ''))
    .findLast((part) => /^\S+\.md$/.test(part));
}

/** The text before `width` cells, and the rest. */
function cutAt(line: string, width: number): [string, string] {
  let used = 0;
  let i = 0;
  for (const char of line) {
    const w = cells(char);
    if (used + w > width) break;
    used += w;
    i += char.length;
  }
  return [line.slice(0, i), line.slice(i)];
}

/** Where every `│` of a line is drawn, in cells. */
function barsOf(line: string): number[] {
  const at: number[] = [];
  let col = 0;
  for (const char of line) {
    if (char === '│') at.push(col);
    col += cells(char);
  }
  return at;
}

/** A plugin pane never sits closer to the left than this. */
const PANE_MIN = 40;
/**
 * A `│` drawn left of where it is: a character the terminal draws two cells wide that `cells`
 * counts as one (emoji such as ✅) shifts the rest of its line this far at most.
 */
const PANE_SLACK = 3;

/**
 * The screen without the plugin pane Claude Code may draw at its right (measured on 2.1.322 in
 * Orca: a `│` divider in one column on every row, another box to its right). The divider is the
 * column where most rows draw a `│`, at least PANE_MIN cells in; it must be on nearly every
 * non-blank row, the last ones included. Each row is cut at its own `│` in that column (or up to
 * PANE_SLACK cells left of it). A screen without such a column is returned as it is.
 */
export function withoutSidePane(lines: string[]): string[] {
  const bars = lines.map(barsOf);
  const count = new Map<number, number>();
  for (const at of bars)
    for (const col of new Set(at)) if (col >= PANE_MIN) count.set(col, (count.get(col) ?? 0) + 1);
  let divider = -1;
  for (const [col, n] of count) if (n > (count.get(divider) ?? 0)) divider = col;
  if (divider < 0) return lines;
  const filled = lines.map((line, i) => (line.trim() ? i : -1)).filter((i) => i >= 0);
  const near = (i: number) =>
    bars[i].filter((col) => col <= divider && col >= divider - PANE_SLACK).at(-1);
  const on = filled.filter((i) => near(i) !== undefined);
  if (filled.length < 5 || on.length < filled.length * 0.8) return lines;
  if (!filled.slice(-3).every((i) => near(i) !== undefined)) return lines;
  return lines.map((line, i) => {
    const col = near(i);
    return col === undefined ? line : cutAt(line, col)[0].trimEnd();
  });
}

/** What Claude Code's dialog on this screen asks, or why there is none. */
export function parseDialog(screen: Screen | null): DialogState {
  if (!screen) return { kind: 'unreadable' };
  if (!screen.text.trim()) return { kind: 'closed' };
  const raw = screen.text.split('\n').map((line) => line.trimEnd());
  // A plugin pane beside the TUI is cut off first: its divider would hide the prompt's rules.
  const lines = withoutSidePane(raw);
  // The main prompt open at the bottom: no dialog, whatever the output above shows.
  if (readPrompt(screen) !== null || readPrompt({ ...screen, text: lines.join('\n') }) !== null)
    return { kind: 'closed' };
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  while (raw.length && !raw.at(-1)!.trim()) raw.pop();
  // A question form (claude-question.ts): read coarsely, from the left edge of each line, so a
  // side pane the cut above missed (or cut wrongly) never decides; the raw screen as a fallback.
  // Under its tab bar it is a question form, even one whose question ends "Do you want …?".
  const form = readForm(lines, screen.height) ?? readForm(raw, screen.height);
  if (form?.tabs) return { kind: form.review ? 'review' : 'question', ...form };
  // The cells a line spans: exact where the host knows them and the line is uncut (the built-in
  // terminal, #513), else counted per character (a wide character two cells).
  const span = (row: number) => {
    const line = lines[row] ?? '';
    return screen.spans?.[row] !== undefined && line === raw[row]
      ? screen.spans[row]
      : [...line].reduce((sum, char) => sum + cells(char), 0);
  };
  const block = rowBlock(lines);
  if (block) {
    const top = lines.findLastIndex((line, i) => i < block.start && RULE.test(line));
    const headAt = lines
      .map((_, i) => i)
      .filter((i) => i > top && i < block.start && lines[i].trim());
    const head = headAt.map((i) => lines[i]);
    const foot = lines.slice(block.end + 1).filter((line) => line.trim());
    const above = lines.slice(Math.max(0, top - 80), Math.max(0, top));
    const headText = head.join('\n');
    const footText = foot.join(' ');
    const { rows } = parseRows(lines, block, span);
    if (
      rows.length &&
      /ready\s+to\s+execute|Would\s+you\s+like\s+to\s+proceed\?/i.test(headText) &&
      (above.some((line) => /Here is Claude's plan:|Ready to code\?/.test(line)) ||
        /\.md\s*$/.test(footText))
    ) {
      const { plan, shows } = planOnScreen(above);
      const file = planFileIn(foot);
      return {
        kind: 'plan',
        plan,
        shows,
        ...(file ? { planFile: file } : {}),
        rows: rows.map((row) =>
          PLAN_TEXT_ROW.test(row.label) || PLAN_TEXT_HINT.test(row.description)
            ? { ...row, input: true }
            : unwrap(row),
        ),
      };
    }
    if (rows.length && head.length >= 2 && /^\s*Do you want\b/.test(head.at(-1)!)) {
      const { before, text } = fenced(head.slice(0, -1), (i) => span(headAt[i]));
      return {
        kind: 'permission',
        title: head[0].trim(),
        lines: before.slice(1).map((line) => unborder(line).trim()),
        fence: text,
        ask: head.at(-1)!.trim(),
        rows: rows.map((row) =>
          // Tab turns Yes/No into a text row ("…, and tell Claude what to do next/differently").
          /tell Claude what to do (?:next|differently)$/i.test(row.label)
            ? { ...row, input: true }
            : unwrap(row),
        ),
      };
    }
  }
  if (form) return { kind: form.review ? 'review' : 'question', ...form };
  return block ? { kind: 'unknown' } : { kind: 'closed' };
}

// ── Which open call the dialog asks about ──────────────────────────────────────────────────

/** Spacing never decides a match; every other character (shell punctuation too) does. */
const spaced = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The heading Claude Code draws for each tool it asks permission for (measured). */
const TITLES: Record<string, string> = {
  Bash: 'Bash command',
  Write: 'Create file',
  Edit: 'Edit file',
  MultiEdit: 'Edit file',
  WebFetch: 'Fetch',
};

/** What a permission dialog says the call does, read from the screen; null when unknown. */
export function subjectOf(d: Extract<Dialog, { kind: 'permission' }>): PromptSubject | null {
  const title = d.title;
  if (title === 'Bash command') return d.fence?.trim() ? { title, command: spaced(d.fence) } : null;
  if (title === 'Create file' || title === 'Edit file')
    return d.lines[0]?.trim() ? { title, path: d.lines[0].trim() } : null;
  if (title === 'Fetch') {
    const url = /^url:\s*(\S+)\s*$/m.exec(d.fence ?? '')?.[1];
    return url ? { title, url } : null;
  }
  return null;
}

const canonicalUrl = (value: unknown) => {
  try {
    return typeof value === 'string' ? new URL(value).href : null;
  } catch {
    return null;
  }
};

/** The paths a file dialog may show for `file`: as written, relative to the call's folder, or under ~. */
function shownPaths(file: string, cwd: string | undefined): string[] {
  const shown = [file];
  if (cwd && path.isAbsolute(file)) {
    const relative = path.relative(cwd, file);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) shown.push(relative);
  }
  const home = os.homedir();
  if (file.startsWith(home + path.sep)) shown.push('~' + file.slice(home.length));
  return shown;
}

/** The call does exactly what the screen says: same tool heading, same command, file or address. */
export function callShows(call: OpenCall, subject: PromptSubject): boolean {
  if (TITLES[call.tool] !== subject.title) return false;
  const input = call.input;
  if (subject.command !== undefined)
    return typeof input.command === 'string' && spaced(input.command) === subject.command;
  if (subject.path !== undefined)
    return (
      typeof input.file_path === 'string' &&
      shownPaths(input.file_path, call.cwd).includes(subject.path)
    );
  if (subject.url !== undefined) {
    const url = canonicalUrl(input.url);
    return !!url && url === canonicalUrl(subject.url);
  }
  return false;
}

/**
 * The dialog shows this plan: the same plan file when both name one, and the plan itself.
 * Everything the dialog shows must be the plan the call wrote, compared with its raw input (the
 * stored copy hides secret-like words the screen still shows): all of it when the whole box is
 * on screen, its start when the bottom is cut, its end when the top is cut (then the plan file
 * must be named on both sides too). A plan edited in the meantime (ctrl+g) never matches.
 * The plan is drawn as Claude Code renders its markdown (claude-markdown.ts); only spacing and
 * line wrapping are left out of the comparison, every other character counts.
 */
function plans(
  d: Extract<Dialog, { kind: 'plan' }>,
  r: Extract<InputRequest, { kind: 'plan' }>,
  call?: OpenCall,
): boolean {
  const raw = call?.input ?? {};
  const file =
    typeof raw.planFilePath === 'string' && raw.planFilePath.trim()
      ? raw.planFilePath.trim()
      : r.planFile;
  if (file && d.planFile && path.basename(file) !== path.basename(d.planFile)) return false;
  const shown = drawn(d.plan);
  if (d.shows === 'end' && !(file && d.planFile)) return false;
  return drawnMarkdown(typeof raw.plan === 'string' ? raw.plan : r.plan).some(
    (want) =>
      !!shown &&
      shown.length >= Math.min(8, want.length) &&
      (d.shows === 'start'
        ? want.startsWith(shown)
        : d.shows === 'end'
          ? want.endsWith(shown)
          : want === shown),
  );
}

/** The dialog asks this request: a question form (one of its questions, or its review) or this plan. */
function asks(d: Dialog, r: InputRequest, call?: OpenCall): boolean {
  if (r.kind === 'question')
    return (d.kind === 'question' || d.kind === 'review') && formShows(d, r);
  if (r.kind === 'plan') return d.kind === 'plan' && plans(d, r, call);
  return false;
}

/** The dialog still asks what was identified (re-read before and after every key). */
function stillAsks(d: Dialog, asked: Asked): boolean {
  if (asked.request.kind !== 'permission') return asks(d, asked.request, asked.call);
  if (d.kind !== 'permission' || !asked.subject) return false;
  const subject = subjectOf(d);
  return (
    !!subject &&
    subject.title === asked.subject.title &&
    subject.command === asked.subject.command &&
    subject.path === asked.subject.path &&
    subject.url === asked.subject.url &&
    callShows(asked.call, subject)
  );
}

function identify(d: Dialog, calls: readonly OpenCall[]): Identified {
  const found: Asked[] = [];
  if (d.kind === 'permission') {
    const subject = subjectOf(d);
    if (!subject) return { status: 'none' };
    for (const call of calls)
      if (callShows(call, subject))
        found.push({ call, request: { kind: 'permission', tool: call.tool }, subject });
  } else
    for (const call of calls) {
      if (!/^(?:AskUserQuestion|ExitPlanMode)$/.test(call.tool)) continue;
      const request = inputRequest(call.tool, call.input);
      // A request a cap cut cannot be compared whole: never answered from here.
      if (!request || request.kind === 'permission' || request.truncated) continue;
      // Questions are found on screen by the call's own words (spacing as written), not by the
      // request as the card shows it (spacing folded, secrets masked).
      const own =
        request.kind === 'question' ? (asWritten(call.input, request) ?? request) : request;
      if (asks(d, own, call)) found.push({ call, request });
    }
  if (found.length === 1) return { status: 'one', asked: found[0] };
  return { status: found.length ? 'many' : 'none' };
}

/**
 * One-shot choices only: allow this once, deny, or approve a plan with every edit still asked.
 * Anything that keeps applying (always allow, don't ask again, switch to auto mode or accept
 * edits, bypass) or that is not known is left to the terminal.
 */
function roleOf(d: Dialog, row: DialogRow): DialogChoice['role'] | null {
  if (row.input || row.aside) return null;
  if (d.kind === 'permission') {
    if (row.label === 'Yes') return 'allow';
    // WebFetch's plain No reads "No, and tell Claude what to do differently (esc)" (measured).
    if (row.label === 'No' || row.label === 'No, and tell Claude what to do differently (esc)')
      return 'deny';
  }
  if (d.kind === 'plan' && row.label === 'Yes, manually approve edits') return 'allow';
  return null;
}

function choices(d: Dialog): DialogChoice[] {
  if (d.kind !== 'plan' && d.kind !== 'permission') return [];
  return d.rows.flatMap((row) => {
    const role = roleOf(d, row);
    return role ? [{ number: row.number, label: row.label, role }] : [];
  });
}

const hasMore = (d: Dialog) =>
  (d.kind === 'plan' || d.kind === 'permission') &&
  d.rows.some((row) => !row.aside && !roleOf(d, row));

// ── Answering ────────────────────────────────────────────────────────────────────────────────

const STEP_MS = 120;
const TRIES = 4;

/** A dialog of one-shot rows: plan approval or a permission prompt (questions: claude-question.ts). */
type Choosing = Extract<Dialog, { kind: 'plan' | 'permission' }>;

/** Stops of the `❯` marker, top to bottom: rows, then asides. */
function stops(d: Choosing): number[] {
  const main = d.rows.filter((row) => !row.aside).map((row) => row.number);
  const aside = d.rows.filter((row) => row.aside).map((row) => row.number);
  return [...main, ...aside];
}
/** Where the marker is (an aside row's marker wins). */
function cursorAt(d: Choosing): number | undefined {
  return (d.rows.find((row) => row.cursor && row.aside) ?? d.rows.find((row) => row.cursor))
    ?.number;
}
const row = (d: Choosing, n: number) => d.rows.find((r) => r.number === n && !r.aside);

class Refusal extends Error {
  constructor(readonly reason: Extract<AnswerOutcome, { status: 'refused' }>['reason']) {
    super(reason);
  }
}

const isChoosing = (state: DialogState): state is Choosing =>
  state.kind === 'plan' || state.kind === 'permission';

/**
 * The flow one plan or permission answer takes: every key is preceded by `proceed()` and a
 * fresh look at the screen, and followed by reading the screen until it shows what the key
 * should have done.
 */
class Flow {
  pressed = false;
  constructor(
    private host: PromptHost,
    private asked: Asked,
    private proceed: () => Promise<boolean>,
  ) {}

  async read(): Promise<Choosing> {
    const state = parseDialog(await this.host.read());
    if (state.kind === 'unreadable') throw new Refusal('unreadable');
    if (!isChoosing(state) || !stillAsks(state, this.asked)) throw new Refusal('changed');
    return state;
  }

  /** Reads until `ok` holds (the screen may lag a frame), else refuses. */
  async expect(ok: (d: Choosing) => boolean): Promise<Choosing> {
    let last: Refusal = new Refusal('unverified');
    for (let i = 0; i < TRIES; i++) {
      if (i) await this.host.wait(STEP_MS);
      try {
        const d = await this.read();
        if (ok(d)) return d;
        last = new Refusal('unverified');
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        last = e;
      }
    }
    throw last;
  }

  async press(keys: PromptKey[]) {
    if (!(await this.proceed())) throw new Refusal('lost');
    this.pressed = true;
    await this.host.press(keys);
  }

  /**
   * Moves the marker to `target` one row at a time: before every arrow the screen must still
   * be this dialog (`same`), and after it the marker must sit on the very next row.
   */
  async goTo(target: number, same: (d: Choosing) => boolean): Promise<Choosing> {
    for (let step = 0; step < 40; step++) {
      const d = await this.expect(same);
      const order = stops(d);
      const from = order.indexOf(cursorAt(d) ?? -1);
      const to = order.indexOf(target);
      if (to < 0) throw new Refusal('bad-choice');
      if (from < 0) throw new Refusal('unverified');
      if (from === to) return d;
      const next = order[from + (to > from ? 1 : -1)];
      await this.press([to > from ? 'Down' : 'Up']);
      await this.expect((n) => same(n) && cursorAt(n) === next);
    }
    throw new Refusal('unverified');
  }

  /** Enter, right after the record, the foreground and the screen say it is still this choice. */
  async commit(check: (d: Choosing) => boolean) {
    if (!(await this.proceed())) throw new Refusal('lost');
    const d = await this.read();
    if (!check(d)) throw new Refusal('unverified');
    this.pressed = true;
    await this.host.press(['Enter']);
  }
}

async function answerChoice(
  s: Flow,
  choice: Extract<PromptChoice, { kind: 'plan' | 'permission' }>,
) {
  const d = await s.read();
  const target = row(d, choice.number);
  // The choice the person saw: same number, same words, and a one-shot choice.
  if (!target || plain(target.label) !== plain(choice.label) || !roleOf(d, target))
    throw new Refusal('bad-choice');
  const same = (next: Choosing) => {
    const r2 = row(next, choice.number);
    return !!r2 && r2.label === target.label && !!roleOf(next, r2);
  };
  await s.goTo(choice.number, same);
  await s.commit((next) => same(next) && cursorAt(next) === choice.number);
}

/**
 * Per question, why typed words cannot go in from here: multi-select (never typed from the app).
 * Read from the request: every list question has its text row ("Type something", measured on
 * every version). Questions with previews are not answered from here at all (`declines`).
 */
function noText(_d: Dialog, request: InputRequest): (NoText | null)[] {
  if (request.kind !== 'question') return [];
  return request.questions.map((q) => (q.multiSelect ? 'multi' : null));
}

/** Claude Code's dialogs without a live session: parsing, identifying and keys. */
export const claudeCodeDialogs = {
  agent: 'Claude',
  inspect: async (host: PromptHost): Promise<DialogState> => parseDialog(await host.read()),
  identify,
  choices,
  hasMore,
  takesText: (d: Dialog, request: InputRequest): boolean[] =>
    noText(d, request).map((why) => why === null),
  noText,
  /**
   * Option previews: left to the terminal. 2.1.322 draws them with a notes field and an
   * unnumbered "Chat about this" (keys there type notes or leave the form); 2.1.348 refuses them.
   * 2.1.296's numbered "Chat about this" is not offered either (no `chats`).
   */
  declines: (request: InputRequest) =>
    request.kind === 'question' && request.questions.some(hasPreview) ? ('preview' as const) : null,
  /** The tool result Claude Code recorded holds exactly the answers sent (questions only). */
  recorded: (asked: Asked, choice: PromptChoice, result: unknown): boolean | null =>
    asked.request.kind === 'question' && choice.kind === 'question'
      ? recordedAnswers(asked.request, choice.answers, result, asked.call.input)
      : null,
  async answer(
    host: PromptHost,
    asked: Asked,
    choice: PromptChoice,
    proceed: () => Promise<boolean>,
  ): Promise<AnswerOutcome> {
    const request = asked.request;
    // Questions: keys in the call's own order, the screen only as a guard (claude-question.ts).
    if (choice.kind === 'chat') return { status: 'refused', reason: 'bad-choice', pressed: false };
    if (choice.kind === 'question')
      return request.kind === 'question'
        ? answerForm(
            host,
            parseDialog,
            asWritten(asked.call.input, request) ?? request,
            choice.answers,
            proceed,
          )
        : { status: 'refused', reason: 'bad-choice', pressed: false };
    const s = new Flow(host, asked, proceed);
    try {
      if (choice.kind !== request.kind) throw new Refusal('bad-choice');
      await answerChoice(s, choice);
      return { status: 'submitted' };
    } catch (e) {
      if (e instanceof Refusal) return { status: 'refused', reason: e.reason, pressed: s.pressed };
      throw e;
    }
  },
};
