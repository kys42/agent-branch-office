import type { InputRequest, QuestionAnswer, RequestQuestion } from '../../src/shared/types.js';
import { cells, drawn } from '../composer/screen.js';
import { OTHER_ANSWER_MAX } from '../../src/shared/requests.js';
import type {
  AnswerOutcome,
  DialogState,
  FormRow,
  PromptHost,
  PromptKey,
  QuestionForm,
} from './types.js';

/*
 * Claude Code's AskUserQuestion form, answered by the order of the call's own questions and
 * options (the transcript), never by reading option labels off the screen. Measured on Claude
 * Code 2.1.348 in a disposable tmux pane (docs/development/TERMINAL.md, fixtures `q348-*`):
 *
 *   ────────────────────────────────────────────
 *     Ask  배포 방식 ✔   검증 항목   알림 채널   Submit      (one question: `Ask · 배포 방식`)
 *     │ 이번 변경을 … 골라 주세요.                           (long or multi-line: a `│` gutter)
 *     ❯ 1. 단계적 배포 (Recommended)
 *          카나리 서버에 먼저 …                               (description)
 *       2. 한 번에 배포
 *       4. Type something else                              (multi-select: `N. [ ] label`, `Next`/`Submit`)
 *     ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel
 *
 *   review    Ask  배포 방식 ✔ … Submit / 배포 방식:  한 번에 배포 / … / ❯ 1. Submit answers / 2. Cancel
 *
 * Keys: a digit on a single-select question picks that option and moves on (the next question,
 * the review after the last, or straight to Claude for a lone question); on a multi-select one it
 * toggles that row, the marker staying put, and → moves on (the next question or the review;
 * a lone multi-select question's → puts the marker on `Submit`, where Enter sends it); the text
 * row's digit puts the marker there (typing then fills it, Enter takes it as the answer, as a
 * pick); the review's `Submit answers` digit sends the form. Earlier variants behave the same
 * (2.1.296: digits pick, review `1. Submit answers`; 2.1.322 previews: a digit only moves, Enter
 * picks), so their screens are answered by the same plan.
 *
 * The screen is a guard, read exactly: the tab bar must be this request's (its headers in order,
 * a header cut only where an `…` shows it cut), and what follows it must be the whole question
 * drawn, or on the review every question's whole answer under its own header. Text is compared
 * whole, never by its start: only a form whose top the pane cuts off is matched by the end that
 * shows. Rows are read only from the left edge of their line, so a side pane cannot add any.
 */

type QRequest = Extract<InputRequest, { kind: 'question' }>;

/** Agent text as drawn: markdown marks, gutters and spacing never decide a match. */
export const squash = (text: string) => drawn(text.replace(/[*_`#>|~│]/g, ''));
/** Only spacing and gutters out: answers compared character for character. */
const bare = (text: string) => drawn(text.replace(/│/g, ''));

/** A form's keyboard hints (wrapped onto two lines in a narrow pane, any case). */
const FOOTER =
  /to navigate|enter to (?:select|submit|confirm)|space to toggle|to switch|esc to cancel/i;
/** A horizontal rule from the left edge (a side pane may follow it on the same line). */
const RULE = /^\s*─{8,}/;
/** A numbered row from the left edge: marker, number, multi-select box, the rest. */
const ROW = /^(\s*(?:❯\s*)?)(\d{1,2})\.\s+(?:\[([ ✔✓x])\]\s+)?(.*)$/;
/** The multi-select's unnumbered row under the options (`Next` when a question follows). */
const SUBMIT_ROW = /^\s*(❯\s*)?(?:Submit|Next)\s*$/;
const SUBMIT_FOCUS = /^\s*❯\s*(?:Submit|Next)\b/;
/** A tab bar's first line: 2.1.348 `Ask …`, 2.1.296/2.1.322 `☐ Color`, `←  ☐ Fruit  ✔ Submit  →`. */
const TAB_BAR = /^\s*(?:Ask(?:\s|·|$)|←\s|[☐☒]\s)/;
/** The notes field beside previews (2.1.322): `Notes:` right under the preview box. */
const NOTES = /^(\s*)Notes:\s*(.*)$/;
const NOTES_HINT = 'pressntoaddnotes';
/** The empty text row's hint: "Type something." (2.1.296) or "Type something else" (2.1.348). */
const typeHint = (text: string) => /^Typesomething(?:else)?\.?$/.test(squash(text));
/** The review's two rows, exactly (an option merely starting so is not one). */
const SUBMIT_ANSWERS = /^Submitanswers?$/i;

/** How far in a form's own rows and hints start; a side view's start further right. */
const EDGE = 8;
const leftEdge = (line: string) => line.length - line.trimStart().length <= EDGE;
/** A numbered row of the form itself (not a side view's list), from the left edge. */
const formRow = (line: string) => (leftEdge(line) ? ROW.exec(line) : null);

/** The text of `line` drawn in its first `width` cells. */
function withinCells(line: string, width: number): string {
  let used = 0;
  let out = '';
  for (const char of line) {
    used += cells(char);
    if (used > width) break;
    out += char;
  }
  return out;
}

/** The character drawn starting at cell `col` (wide characters take two cells). */
function atCell(line: string, col: number): string | undefined {
  let used = 0;
  for (const char of line) {
    if (used === col) return char;
    used += cells(char);
    if (used > col) return undefined;
  }
  return undefined;
}

/** The notes field shows nothing typed: empty, or exactly its hint (wrapped or not). */
export const notesEmpty = (notes: string | undefined) =>
  notes !== undefined && (notes === '' || bare(notes) === NOTES_HINT);

/**
 * The preview layout's notes field (2.1.322): a `Notes:` line starting in the column of the
 * preview box's bottom edge (`└`) right above it, with the lines that wrap on in that column.
 * Read as drawn, all of it; a description holding "Notes:" is no field. undefined: none drawn.
 */
function notesField(region: string[]): string | undefined {
  for (let i = region.length - 1; i > 0; i--) {
    const m = NOTES.exec(region[i]);
    if (!m) continue;
    const col = m[1].length;
    const box = region.slice(0, i).findLast((line) => line.trim());
    // `col` counts cells too: the notes line starts with spaces only.
    if (col <= EDGE || box === undefined || atCell(box, col) !== '└') continue;
    const parts = [m[2]];
    for (let j = i + 1; j < region.length; j++) {
      const line = region[j];
      if (!line.trim() || RULE.test(line)) break;
      const indent = line.length - line.trimStart().length;
      if (indent !== col) break;
      parts.push(line.trim());
    }
    // As drawn (the wrapped lines joined by a space): the person's words are never normalised.
    return parts
      .join(' ')
      .split(/\s{3,}|│/)[0]
      .trim();
  }
  return undefined;
}

/** The question form at the bottom of `lines` (prompt already ruled out), or null. */
export function readForm(lines: string[], height?: number): QuestionForm | null {
  const filled = lines.map((line, i) => (line.trim() ? i : -1)).filter((i) => i >= 0);
  if (!filled.length) return null;
  const tail = filled.slice(-3);
  let footAt = tail.find((i) => leftEdge(lines[i]) && FOOTER.test(lines[i]));
  // No hints drawn (a capture cut there): only a review, its two rows at the very bottom.
  if (footAt === undefined) {
    const last = filled.at(-1)!;
    const rows = filled.slice(-2).map((i) => squash(formRow(lines[i])?.[4] ?? ''));
    if (!(SUBMIT_ANSWERS.test(rows[0] ?? '') && rows[1] === 'Cancel')) return null;
    footAt = last + 1;
  }
  // Up from the footer to the form's top rule. An inner rule (2.1.296's "Chat about this"
  // below it) has no option above it yet: go on past it.
  let top = footAt;
  let ruled = false;
  for (let i = footAt - 1; i >= 0 && footAt - i < 160; i--) {
    const line = lines[i];
    if (RULE.test(line)) {
      const seen = lines.slice(i + 1, footAt).some((l) => {
        const m = formRow(l);
        return !!m && squash(m[4]) !== 'Chataboutthis';
      });
      if (seen) {
        ruled = true;
        break;
      }
    }
    top = i;
  }
  // The form is as wide as its rules: anything drawn right of them is a side pane's.
  const ruleWidth = Math.max(
    0,
    ...lines
      .slice(Math.max(0, top - 2), footAt)
      .map((line) => (RULE.test(line) ? /^\s*─+/.exec(line)![0].length : 0)),
  );
  const region = lines
    .slice(top, footAt)
    .map((line) => (ruleWidth ? withinCells(line, ruleWidth).replace(/[\s│┃]+$/, '') : line));
  const found = region
    .map((line, i) => ({ m: formRow(line), i }))
    .filter((x): x is { m: RegExpExecArray; i: number } => !!x.m);
  if (!found.length) return null;
  // Rows share the column of their number; a deeper line that reads like one is a description.
  const colOf = (m: RegExpExecArray) => m[1].replace('❯', ' ').length;
  const counts = new Map<number, number>();
  for (const { m } of found) counts.set(colOf(m), (counts.get(colOf(m)) ?? 0) + 1);
  const col = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const own = found.filter(({ m }) => colOf(m) === col);
  const rows: FormRow[] = own.map(({ m, i }, k) => {
    // Under a row, up to the next row, a rule or the multi-select's Submit row.
    const end = own[k + 1]?.i ?? region.length;
    const below: string[] = [];
    for (let j = i + 1; j < end; j++) {
      if (RULE.test(region[j]) || SUBMIT_ROW.test(region[j])) break;
      if (region[j].trim()) below.push(region[j]);
    }
    return {
      number: Number(m[2]),
      cursor: m[1].includes('❯'),
      ...(m[3] !== undefined ? { checked: m[3] !== ' ' } : {}),
      text: m[4].trim(),
      below,
    };
  });
  // Numbered 1, 2, 3 … in order, or it is not a form read here.
  if (rows.some((row, i) => row.number !== i + 1)) return null;
  const above = region.slice(0, own[0].i);
  const first = above.find((line) => line.trim());
  const notes = notesField(region);
  return {
    lines: region,
    above,
    head: squash(above.join('\n')),
    bare: bare(above.join('\n')),
    rows,
    submitFocus: region.some((line) => leftEdge(line) && SUBMIT_FOCUS.test(line)),
    review:
      rows.length === 2 &&
      SUBMIT_ANSWERS.test(squash(rows[0].text)) &&
      squash(rows[1].text) === 'Cancel',
    tabs: !!first && leftEdge(first) && TAB_BAR.test(first),
    cutTop: !ruled,
    footer: lines
      .slice(footAt, (filled.at(-1) ?? footAt) + 1)
      .join(' ')
      .toLowerCase(),
    ...(notes !== undefined ? { notes } : {}),
    ...(height ? { height } : {}),
  };
}

// ── What the form shows ──────────────────────────────────────────────────────────────────────

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A header in the tab bar: whole, or cut where an `…` says so (a narrow pane, 2.1.322). */
function headerPattern(header: string, norm: (text: string) => string) {
  const h = norm(header);
  const cut = [...Array(Math.max(0, h.length - 1)).keys()]
    .map((k) => escape(h.slice(0, k + 1)) + '…')
    .join('|');
  return `(?:${escape(h)}${cut ? `|${cut}` : ''})`;
}

/**
 * The request's tab bar at the start of `head`: 2.1.348's `Ask · H` (one question) or
 * `Ask H1 ✔ H2 … Submit` (a ✔ after each answered header), or 2.1.296/2.1.322's `☐ H` and
 * `← ☒ H1 ☐ H2 ✔ Submit →` (☒ answered). Returns what follows it and which questions show answered;
 * null when the bar is not this request's, or a question has no header to show.
 */
function tabsOf(
  head: string,
  r: QRequest,
  norm: (text: string) => string = squash,
): { rest: string; answered: boolean[] } | null {
  if (r.questions.some((q) => !q.header || !norm(q.header))) return null;
  const hs = r.questions.map((q) => headerPattern(q.header!, norm));
  const n = hs.length;
  const forms: { re: RegExp; marks: (m: RegExpExecArray) => boolean[] }[] = [
    {
      re: new RegExp(
        n === 1 ? `^Ask·${hs[0]}(✔?)` : `^Ask${hs.map((h) => `${h}(✔?)`).join('')}Submit`,
        'u',
      ),
      marks: (m) => r.questions.map((_, i) => m[i + 1] === '✔'),
    },
    {
      re: new RegExp(`^←?${hs.map((h) => `([☐☒])${h}`).join('')}(?:✔Submit)?→?`, 'u'),
      marks: (m) => r.questions.map((_, i) => m[i + 1] === '☒'),
    },
  ];
  for (const { re, marks } of forms) {
    const m = re.exec(head);
    if (m) return { rest: head.slice(m[0].length), answered: marks(m) };
  }
  return null;
}

/**
 * What can be left of a tab bar whose top the pane cut off: the end of one of its pieces, then
 * whole pieces only (headers, `Ask`, `Submit`, marks).
 */
function tabRemnant(text: string, r: QRequest): boolean {
  if (!text) return true;
  const pieces = ['Ask', 'Submit', ...r.questions.map((q) => squash(q.header ?? ''))].filter(
    Boolean,
  );
  const whole = new RegExp(`^(?:${pieces.map(escape).join('|')}|[☐☒✔←→·…])*$`, 'u');
  for (let k = 0; k <= text.length; k++)
    if (whole.test(text.slice(k)) && (k === 0 || pieces.some((p) => p.endsWith(text.slice(0, k)))))
      return true;
  return false;
}

/**
 * Which question of the request the form shows, -1 for none. Under this request's tab bar the
 * whole question must follow and nothing else. A form whose top is cut off (no rule above it on
 * screen) shows only an end: either the end of exactly one question, or a whole question under
 * what is left of the bar.
 */
export function shownQuestion(form: QuestionForm, r: QRequest): number {
  if (form.review) return -1;
  const texts = r.questions.map((q) => squash(q.question));
  const tabs = tabsOf(form.head, r);
  if (tabs) {
    const hits = texts.flatMap((t, i) => (t && t === tabs.rest ? [i] : []));
    return hits.length === 1 ? hits[0] : -1;
  }
  if (!form.cutTop || !form.head) return -1;
  const hits = texts.flatMap((t, i) =>
    t &&
    (t.endsWith(form.head) ||
      (form.head.endsWith(t) && tabRemnant(form.head.slice(0, -t.length), r)))
      ? [i]
      : [],
  );
  return hits.length === 1 ? hits[0] : -1;
}

/** Questions the tab bar shows answered (`✔` after a header, or `☒`); null when not its bar. */
export const answeredTabs = (form: QuestionForm, r: QRequest) =>
  tabsOf(form.head, r)?.answered ?? null;

/**
 * The review's entry for each question, as drawn (only spacing and gutters out), null for one
 * not listed (2.1.296 lists only the answered ones). 2.1.348: `header:  answer` per question in
 * order under the tab bar; 2.1.296: `Review your answers`, `● question` / `→ answer` each, then
 * `Ready to submit your answers?`. Null when the review is not this request's or not all of it
 * shows (its top cut off).
 */
export function reviewEntries(form: QuestionForm, r: QRequest): (string | null)[] | null {
  if (!form.review || form.cutTop) return null;
  const lines = form.above.filter((line) => line.trim());
  const indent = (line: string) => line.length - line.trimStart().length;
  // The tab bar: the first lines (it may wrap), exactly this request's and nothing after it.
  const bar = [...lines.keys()].find(
    (k) => k > 0 && tabsOf(bare(lines.slice(0, k).join('\n')), r, bare)?.rest === '',
  );
  if (bar === undefined) return null;
  const body = lines.slice(bar);
  const headers = r.questions.map((q) => `${bare(q.header!)}:`);
  if (body.length && bare(body[0]).startsWith(headers[0])) {
    // 2.1.348: one entry per question in order, each starting its own line at the entries'
    // column with its header; a line further in wraps the entry above it.
    const col = indent(body[0]);
    const entries: string[] = [];
    for (const line of body) {
      if (indent(line) > col && entries.length) {
        entries[entries.length - 1] += bare(line);
        continue;
      }
      const tag = headers[entries.length];
      if (indent(line) !== col || !tag || !bare(line).startsWith(tag)) return null;
      entries.push(bare(line).slice(tag.length));
    }
    return entries.length === headers.length ? entries : null;
  }
  // 2.1.296: `Review your answers` (and a warning), then `● question` / `→ answer` blocks (the
  // answered ones, in order), then `Ready to submit your answers?`.
  const words = body.map(bare);
  let at = words[0] === 'Reviewyouranswers' ? 1 : -1;
  if (at < 0 || words.at(-1) !== 'Readytosubmityouranswers?') return null;
  if (words[at] === '⚠Youhavenotansweredallquestions') at++;
  const entries: (string | null)[] = r.questions.map(() => null);
  let qi = 0;
  const end = words.length - 1;
  while (at < end) {
    if (!words[at].startsWith('●')) return null;
    let question = words[at++].slice(1);
    while (at < end && !words[at].startsWith('→') && !words[at].startsWith('●'))
      question += words[at++];
    if (at >= end || !words[at].startsWith('→')) return null;
    let answer = words[at++].slice(1);
    while (at < end && !words[at].startsWith('●')) answer += words[at++];
    const i = r.questions.findIndex((q, k) => k >= qi && bare(q.question) === question);
    if (i < 0) return null;
    entries[i] = answer;
    qi = i + 1;
  }
  return entries;
}

/** The form's review lists this request (its tab bar, and every entry under it readable). */
export const reviewShows = (form: QuestionForm, r: QRequest) => reviewEntries(form, r) !== null;

/** The form is about this request (a question of it, or its review). */
export const formShows = (form: QuestionForm, r: QRequest) =>
  shownQuestion(form, r) >= 0 || reviewShows(form, r);

/** Claude Code draws a single-select question with option previews side by side (2.1.322). */
export const previewLayout = (q: RequestQuestion) =>
  !q.multiSelect && q.options.some((o) => o.preview !== undefined || !!o.previewCut);

/**
 * The longest typed answer sent. Measured on 2.1.348: a one-line paste into the text row is drawn
 * whole up to 3,000 characters (never folded into `[Pasted text …]`); the cap keeps the wrapped row
 * on screen in a narrow pane, where it is read back whole before Enter.
 */
export const OTHER_MAX = OTHER_ANSWER_MAX;
/** Typed words the text row shows back exactly: one line, no control characters, not too long. */
export const sendableText = (text: string) =>
  !!text.trim() && text.length <= OTHER_MAX && !/[\u0000-\u001f\u007f-\u009f]/.test(text);

/** Each question's answer as Claude Code records it: the labels picked, or the words typed. */
export function expectedAnswers(r: QRequest, answers: QuestionAnswer[]): string[][] {
  return r.questions.map((q, qi) => {
    const a = answers[qi];
    if ('other' in a) return [a.other];
    return [...new Set(a.options)].sort((x, y) => x - y).map((i) => q.options[i].label);
  });
}

/**
 * `text` is exactly these items joined by `sep`, each once, in any order (a set: none missing,
 * none extra). Each item may be drawn in more than one way (`forms`).
 */
function joinsExactly(text: string, items: string[][], sep: string): boolean {
  if (!items.length) return text === '';
  return items.some((forms, i) =>
    forms.some((f) => {
      if (!text.startsWith(f)) return false;
      const rest = text.slice(f.length);
      const others = [...items.slice(0, i), ...items.slice(i + 1)];
      if (!others.length) return rest === '';
      return rest.startsWith(sep) && joinsExactly(rest.slice(sep.length), others, sep);
    }),
  );
}

/** A review entry (spacing out) shows exactly this answer: one label or words, or the set picked. */
function entryShows(entry: string, want: string[]): boolean {
  // 2.1.296 quotes a label holding `, ` or `"` as JSON.
  const forms = want.map((label) => [...new Set([bare(label), bare(JSON.stringify(label))])]);
  return joinsExactly(entry, forms, ',');
}

/**
 * The tool result Claude Code recorded holds exactly this choice (`toolUseResult.answers`: each
 * question's text to its answer, labels joined by `, ` in any order). null when the record does
 * not say (another shape, no answers).
 */
export function recordedAnswers(
  r: QRequest,
  answers: QuestionAnswer[],
  result: unknown,
  input?: unknown,
): boolean | null {
  const got = (result as { answers?: unknown } | null)?.answers;
  if (!got || typeof got !== 'object') return null;
  const map = got as Record<string, unknown>;
  // Compared with the call's own words (`input`, as Claude Code got them), never the request as
  // shown (spacing folded, secrets masked): the record keys and labels are those words.
  const own = input === undefined ? r : asWritten(input, r);
  if (!own) return null;
  const want = expectedAnswers(own, answers);
  return own.questions.every((q, qi) => {
    const value = map[q.question];
    return (
      typeof value === 'string' &&
      joinsExactly(
        value,
        want[qi].map((w) => [w]),
        ', ',
      )
    );
  });
}

/**
 * The request with the call's own question texts and labels (`input.questions` as written), or
 * null when the input does not have the request's shape (questions and options, in order).
 */
function asWritten(input: unknown, r: QRequest): QRequest | null {
  const qs = (input as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(qs) || qs.length !== r.questions.length) return null;
  const questions = r.questions.map((q, qi) => {
    const raw = qs[qi] as { question?: unknown; options?: unknown } | null;
    const options = raw?.options;
    if (
      typeof raw?.question !== 'string' ||
      !Array.isArray(options) ||
      options.length !== q.options.length
    )
      return null;
    const labels = options.map((o) => (o as { label?: unknown } | null)?.label);
    if (labels.some((label) => typeof label !== 'string')) return null;
    return {
      ...q,
      question: raw.question,
      options: q.options.map((o, oi) => ({ ...o, label: labels[oi] as string })),
    };
  });
  return questions.every(Boolean) ? { ...r, questions: questions as RequestQuestion[] } : null;
}

// ── Answering ────────────────────────────────────────────────────────────────────────────────

class Stop extends Error {
  constructor(readonly reason: Extract<AnswerOutcome, { status: 'refused' }>['reason']) {
    super(reason);
  }
}

/** How often and how long a step's outcome is looked for (each key gets up to ~3 s). */
const STEP_MS = 150;
const TRIES = 20;
/** Reads in a row without the form before a lone single-select question counts as sent. */
const GONE_READS = 5;
/** A pane lower than this cannot show a review of n questions whole (14 + 2 per question). */
const reviewRows = (n: number) => 14 + 2 * n;

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const digit = (n: number): PromptKey => {
  const key = DIGITS[n - 1];
  if (!key) throw new Stop('ambiguous');
  return key;
};

type Seen = { kind: 'form'; form: QuestionForm } | { kind: 'gone' } | { kind: 'unreadable' };
type Check = (seen: Seen) => unknown;

/** The steps of one answer: every key after `proceed()` and a fresh look, every outcome read. */
class Steps {
  pressed = false;
  constructor(
    private host: PromptHost,
    private parse: (screen: Awaited<ReturnType<PromptHost['read']>>) => DialogState,
    private r: QRequest,
    private proceed: () => Promise<boolean>,
  ) {}

  async look(): Promise<Seen> {
    const state = this.parse(await this.host.read());
    if (state.kind === 'unreadable') return { kind: 'unreadable' };
    if ((state.kind === 'question' || state.kind === 'review') && formShows(state, this.r))
      return { kind: 'form', form: state };
    // The prompt, another dialog, something unknown: not this call's form any more.
    return { kind: 'gone' };
  }

  /** Reads until `ok` says what the last key should have done, else stops (`unverified`). */
  async until<T>(ok: (seen: Seen) => T | null | undefined): Promise<T> {
    for (let i = 0; i < TRIES; i++) {
      if (i) await this.host.wait(STEP_MS);
      const seen = await this.look();
      const got = ok(seen);
      if (got !== null && got !== undefined) return got;
    }
    throw new Stop('unverified');
  }

  /** The screen right now, as `ok` must find it; else it changed under us (`changed`). */
  async now<T>(ok: (seen: Seen) => T | null | undefined): Promise<T> {
    const got = ok(await this.look());
    if (got === null || got === undefined) throw new Stop('changed');
    return got;
  }

  /** Right before a key: still allowed, and the screen still shows what `still` expects. */
  private async ready(still: Check) {
    if (!(await this.proceed())) throw new Stop('lost');
    if (!still(await this.look())) throw new Stop('changed');
  }

  async press(key: PromptKey, still: Check) {
    await this.ready(still);
    this.pressed = true;
    await this.host.press([key]);
  }

  async type(text: string, still: Check) {
    await this.ready(still);
    this.pressed = true;
    await this.host.type(text);
  }

  /**
   * The one guard every key of a question passes, on the screen read right before it (after
   * `proceed`: Claude at its terminal, this call still open): the form shows question `qi` with
   * the call's labels in order (`shaped`), its notes field clear, its text row as `text` says,
   * and whatever `also` asks of this very screen (a box still off, the marker on a row, …).
   */
  preKey(qi: number, text: TextRow, also: (form: QuestionForm) => boolean = () => true) {
    const q = this.r.questions[qi];
    const here = this.question(qi);
    return (seen: Seen) => {
      const f = here(seen);
      return f && notesClear(f, q) && textRowIs(f, q, text) && also(f) ? f : null;
    };
  }

  /** The form showing question `qi` (not the review), drawn the way that question is. */
  question(qi: number) {
    const q = this.r.questions[qi];
    return (seen: Seen) =>
      seen.kind === 'form' &&
      !seen.form.review &&
      shownQuestion(seen.form, this.r) === qi &&
      shaped(seen.form, q)
        ? seen.form
        : null;
  }
}

const rowOf = (form: QuestionForm, n: number) => form.rows.find((row) => row.number === n);
const cursorOn = (form: QuestionForm, n: number) => !!rowOf(form, n)?.cursor;
/**
 * Notes typed beside previews go to Claude with the answer, so a preview question is answered
 * only once its notes field is seen empty (or showing exactly its hint). No field: refused.
 */
const notesClear = (form: QuestionForm, q: RequestQuestion) =>
  !previewLayout(q) || notesEmpty(form.notes);
const isChat = (row?: FormRow) => !!row && squash(row.text) === 'Chataboutthis';

/** What a row shows of itself: a preview box drawn to its right (2.1.322) is not its text. */
const ownText = (line: string) => line.replace(/\s{2,}[┌│└┐┘─].*$/, '');

/**
 * The row shows exactly this label: its first line and the lines that wrap on (a description
 * may follow), or, where it is drawn cut (`…`), exactly the part before the cut.
 */
export function labelShown(row: FormRow, label: string): boolean {
  const want = bare(label);
  let shown = bare(ownText(row.text));
  for (let k = 0; ; k++) {
    if (shown === want) return true;
    if (shown.length > 1 && shown.endsWith('…') && want.startsWith(shown.slice(0, -1))) return true;
    if (k >= row.below.length || !want.startsWith(shown)) return false;
    shown += bare(ownText(row.below[k]));
  }
}

/**
 * The rows are this question's: one per option showing that option's label in the call's
 * order, then the text row (none beside previews), then at most 2.1.296's "Chat about this"; a
 * box on every option row exactly when it is multi-select.
 */
function shaped(form: QuestionForm, q: RequestQuestion): boolean {
  const n = q.options.length;
  const own = previewLayout(q) ? n : n + 1;
  const rows = form.rows;
  if (rows.length !== own && !(rows.length === own + 1 && isChat(rows[own]))) return false;
  return rows
    .slice(0, n)
    .every(
      (row, i) =>
        (row.checked !== undefined) === q.multiSelect && labelShown(row, q.options[i].label),
    );
}

/** What the question's text row must show at a key. */
type TextRow =
  /** Nobody writing in it: the marker elsewhere, only its hint (any digit, →, Enter elsewhere). */
  | 'idle'
  /** The marker on it, only its hint, nothing wrapping on (right before the words go in). */
  | 'placeholder'
  /** The marker on it, showing exactly these words (right before Enter takes them). */
  | { words: string };

function textRowIs(form: QuestionForm, q: RequestQuestion, want: TextRow): boolean {
  if (previewLayout(q)) return want === 'idle';
  const row = rowOf(form, q.options.length + 1);
  if (!row) return false;
  if (want === 'idle') return !row.cursor && typeHint(row.text) && !row.below.length;
  if (want === 'placeholder') return row.cursor && typeHint(row.text) && !row.below.length;
  return row.cursor && bare([row.text, ...row.below].join('')) === bare(want.words);
}

/** Exactly the picked rows ticked: none missing, none other (the text row included). */
const exactlyTicked = (form: QuestionForm, picks: number[]) =>
  form.rows.every((row, i) => !!row.checked === picks.includes(i));
/** Nothing ticked outside the picks (the text row included). */
const ticksWithin = (form: QuestionForm, picks: number[]) =>
  form.rows.every((row, i) => !row.checked || picks.includes(i));

/** Validates the choice against the request before any key. */
function checkChoice(r: QRequest, answers: QuestionAnswer[]) {
  if (answers.length !== r.questions.length) throw new Stop('bad-choice');
  r.questions.forEach((q, qi) => {
    // A digit per row: the text row's number must be a single digit too.
    if (q.options.length + 1 > DIGITS.length) throw new Stop('ambiguous');
    const a = answers[qi];
    if ('other' in a) {
      if (q.multiSelect || previewLayout(q)) throw new Stop('bad-choice');
      if (!sendableText(a.other)) throw new Stop('text');
      return;
    }
    const picks = [...new Set(a.options)];
    if (!picks.length || picks.some((i) => !Number.isInteger(i) || i < 0 || i >= q.options.length))
      throw new Stop('bad-choice');
    if (!q.multiSelect && picks.length !== 1) throw new Stop('bad-choice');
  });
  // Every question told apart by its text and header (the review lists answers under headers).
  const texts = r.questions.map((q) => squash(q.question));
  const headers = r.questions.map((q) => bare(q.header ?? ''));
  if (
    texts.some((a, i) => !a || texts.indexOf(a) !== i) ||
    headers.some((h, i) => !h || headers.indexOf(h) !== i)
  )
    throw new Stop('ambiguous');
}

/** After the last question: the review is submitted once it lists exactly these answers. */
async function submitReview(s: Steps, r: QRequest, answers: QuestionAnswer[]) {
  const want = expectedAnswers(r, answers);
  const isReview = (seen: Seen) => (seen.kind === 'form' && seen.form.review ? seen.form : null);
  const review = await s.until(isReview);
  // Whole: every question's whole answer under its own entry, nothing missing or extra.
  const entries = reviewEntries(review, r);
  if (!entries || entries.some((entry, qi) => entry === null || !entryShows(entry, want[qi])))
    throw new Stop('unverified');
  await s.press(digit(review.rows[0].number), (seen) => {
    const again = isReview(seen);
    return again && JSON.stringify(reviewEntries(again, r)) === JSON.stringify(entries);
  });
}

/**
 * After a pick on question `qi`: the next question, or after the last the review (several
 * questions), the `Submit` row (a lone multi-select one), or the form gone (only a lone
 * single-select question: it goes straight to Claude). Anything else unseen stops (`unverified`).
 */
async function moveOn(s: Steps, r: QRequest, answers: QuestionAnswer[], qi: number) {
  const last = r.questions.length - 1;
  if (qi < last) {
    await s.until(s.question(qi + 1));
    return;
  }
  const lone = r.questions.length === 1;
  // Only a lone single-select question's digit sends the form: no key follows it, and the
  // closing is checked afterwards (answers.ts). Any other form is gone only through its review
  // or Submit row: a frame without it (mid-redraw, unreadable) is waited out, never taken as done.
  const straight = lone && !r.questions[0].multiSelect;
  // A lone single-select form may still bring a review: it is gone only once nothing of it shows
  // for GONE_READS reads in a row (a frame mid-redraw, or unreadable, is one read).
  let gone = 0;
  const next = await s.until((seen) => {
    if (seen.kind !== 'form') {
      gone++;
      return straight && gone >= GONE_READS ? 'done' : null;
    }
    gone = 0;
    if (seen.form.review) return 'review';
    return lone && seen.form.submitFocus ? 'submit' : null;
  });
  if (next === 'review') await submitReview(s, r, answers);
  else if (next === 'submit') {
    // A lone multi-select question: the marker on `Submit`, and exactly the picks still ticked
    // (the person may have changed a box meanwhile).
    const a = answers[qi];
    const picks = 'options' in a ? [...new Set(a.options)] : [];
    const onSubmit = s.preKey(qi, 'idle', (f) => f.submitFocus && exactlyTicked(f, picks));
    await s.until(onSubmit);
    await s.press('Enter', onSubmit);
  }
}

/**
 * Answers the form the way a person at the keyboard would, in the call's order: question by
 * question, the digit of each picked option (the transcript's order), → after a multi-select
 * one, the text row's digit and the words for a typed answer, then the review's Submit. Each key
 * waits until the screen shows the step it should have made.
 */
export async function answerForm(
  host: PromptHost,
  parse: (screen: Awaited<ReturnType<PromptHost['read']>>) => DialogState,
  r: QRequest,
  answers: QuestionAnswer[],
  proceed: () => Promise<boolean>,
): Promise<AnswerOutcome> {
  const s = new Steps(host, parse, r, proceed);
  try {
    checkChoice(r, answers);
    // From the first question, as the form opens: elsewhere (another tab, the review, a tab
    // already answered) the person is answering in the terminal.
    const start = await s.look();
    if (start.kind === 'unreadable') throw new Stop('unreadable');
    if (start.kind !== 'form') throw new Stop('changed');
    // All of it on screen, and room for the review (else it would be checked only after keys).
    if (start.form.cutTop) throw new Stop('ambiguous');
    if (
      r.questions.length > 1 &&
      start.form.height &&
      start.form.height < reviewRows(r.questions.length)
    )
      throw new Stop('ambiguous');
    if (start.form.review || shownQuestion(start.form, r) !== 0) throw new Stop('partial');
    if (answeredTabs(start.form, r)?.some(Boolean)) throw new Stop('partial');
    // Preflight, before any key: notes on every preview tab must be seen clear. Only the open
    // tab's show; another tab's cannot be seen without leaving this one, so such a form is left
    // to the terminal rather than answered halfway.
    if (r.questions.some((q, qi) => qi > 0 && previewLayout(q))) throw new Stop('notes');
    if (!notesClear(start.form, r.questions[0])) throw new Stop('notes');
    for (let qi = 0; qi < r.questions.length; qi++) {
      const q = r.questions[qi];
      const a = answers[qi];
      const form = await s.until(s.question(qi));
      if (!notesClear(form, q)) throw new Stop('notes');
      if (!textRowIs(form, q, 'idle')) throw new Stop('partial');
      if ('other' in a) {
        const n = q.options.length + 1;
        await s.press(digit(n), s.preKey(qi, 'idle'));
        // The marker on the text row, its hint only: then the words, then Enter once the row
        // shows exactly them.
        await s.until(s.preKey(qi, 'placeholder'));
        await s.type(a.other, s.preKey(qi, 'placeholder'));
        const typed = s.preKey(qi, { words: a.other });
        await s.until(typed);
        await s.press('Enter', typed);
        await moveOn(s, r, answers, qi);
        continue;
      }
      const picks = [...new Set(a.options)].sort((x, y) => x - y);
      if (!q.multiSelect) {
        const n = picks[0] + 1;
        if (previewLayout(q)) {
          // Beside previews a digit only moves: Enter picks the row it moved to.
          await s.press(digit(n), s.preKey(qi, 'idle'));
          const moved = s.preKey(qi, 'idle', (f) => cursorOn(f, n));
          await s.until(moved);
          await s.press('Enter', moved);
        } else await s.press(digit(n), s.preKey(qi, 'idle'));
        await moveOn(s, r, answers, qi);
        continue;
      }
      // Multi-select: each pick decided on the screen read right then — ticked already, nothing
      // pressed; still off, its digit, and only while that box is still off and nothing outside
      // the picks is ticked (someone choosing in the terminal).
      if (!ticksWithin(form, picks)) throw new Stop('partial');
      for (const oi of picks) {
        const n = oi + 1;
        const now = await s.now(s.preKey(qi, 'idle', (f) => ticksWithin(f, picks)));
        if (rowOf(now, n)?.checked) continue;
        await s.press(
          digit(n),
          s.preKey(qi, 'idle', (f) => ticksWithin(f, picks) && rowOf(f, n)?.checked === false),
        );
        await s.until(s.preKey(qi, 'idle', (f) => !!rowOf(f, n)?.checked));
      }
      // Exactly the picked rows ticked, then on.
      const exact = s.preKey(qi, 'idle', (f) => exactlyTicked(f, picks));
      if (!exact(await s.look())) throw new Stop('unverified');
      await s.press('Right', exact);
      await moveOn(s, r, answers, qi);
    }
    return { status: 'submitted' };
  } catch (e) {
    if (e instanceof Stop) return { status: 'refused', reason: e.reason, pressed: s.pressed };
    throw e;
  }
}

/**
 * The shown question's own "Chat about this" row (2.1.296): numbered right after its text row,
 * below its options. 2.1.348 draws none; 2.1.322 previews draw it unnumbered: none then.
 */
export function chatRow(form: QuestionForm, r: QRequest): FormRow | undefined {
  const qi = shownQuestion(form, r);
  if (qi < 0) return undefined;
  const q = r.questions[qi];
  const n = q.options.length;
  if (previewLayout(q) || !shaped(form, q) || form.rows.length !== n + 2) return undefined;
  return typeHint(form.rows[n].text) && isChat(form.rows[n + 1]) ? form.rows[n + 1] : undefined;
}

/**
 * Chat is offered from the first question of an untouched form with its own chat row, and
 * never when a question has previews: notes typed on another tab would go along unseen.
 */
export const chatOffered = (form: QuestionForm, r: QRequest) =>
  !form.review &&
  !form.cutTop &&
  shownQuestion(form, r) === 0 &&
  !r.questions.some(previewLayout) &&
  !answeredTabs(form, r)?.some(Boolean) &&
  !form.rows.some((row) => row.checked) &&
  textRowIs(form, r.questions[0], 'idle') &&
  !!chatRow(form, r);

/** "Chat about this": only from a form nothing was chosen on, by the row's own digit. */
export async function answerChat(
  host: PromptHost,
  parse: (screen: Awaited<ReturnType<PromptHost['read']>>) => DialogState,
  r: QRequest,
  proceed: () => Promise<boolean>,
): Promise<AnswerOutcome> {
  const s = new Steps(host, parse, r, proceed);
  try {
    const start = await s.look();
    if (start.kind === 'unreadable') throw new Stop('unreadable');
    if (start.kind !== 'form' || start.form.review) throw new Stop('changed');
    if (r.questions.some(previewLayout) || !chatRow(start.form, r)) throw new Stop('bad-choice');
    if (!chatOffered(start.form, r)) throw new Stop('partial');
    const row = chatRow(start.form, r)!;
    await s.press(
      digit(row.number),
      s.preKey(0, 'idle', (f) => chatOffered(f, r) && chatRow(f, r)?.number === row.number),
    );
    return { status: 'submitted' };
  } catch (e) {
    if (e instanceof Stop) return { status: 'refused', reason: e.reason, pressed: s.pressed };
    throw e;
  }
}
