import type { InputRequest, QuestionAnswer, RequestQuestion } from '../../src/shared/types.js';
import { drawn } from '../composer/screen.js';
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
 *   review    배포 방식:  한 번에 배포 / … / ❯ 1. Submit answers / 2. Cancel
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
 * The screen is only a guard: a question form must be open at the bottom, showing this call's
 * question at each step, read in ways a side pane, a wrapped line or wide characters cannot
 * break — rows only from the left edge of their line, the question by the longest prefix of its
 * text found in the lines above the rows, whitespace and gutters aside. Anything else stops.
 */

type QRequest = Extract<InputRequest, { kind: 'question' }>;

/** Agent text as drawn: markdown marks, gutters and spacing never decide a match. */
export const squash = (text: string) => drawn(text.replace(/[*_`#>|~│]/g, ''));

/** A form's keyboard hints (wrapped onto two lines in a narrow pane, any case). */
const FOOTER =
  /to navigate|enter to (?:select|submit|confirm)|space to toggle|to switch|esc to cancel/i;
/** A horizontal rule from the left edge (a side pane may follow it on the same line). */
const RULE = /^\s*─{8,}/;
/** A numbered row from the left edge: marker, number, multi-select box, the rest. */
const ROW = /^(\s*(?:❯\s*)?)(\d{1,2})\.\s+(?:\[([ ✔✓x])\]\s+)?(.*)$/;
/** The multi-select's unnumbered row under the options, with the marker. */
const SUBMIT_FOCUS = /^\s*❯\s*(?:Submit|Next)\b/;
const NOTES = /\bNotes:\s*(.*)$/;
const NOTES_HINT = 'pressntoaddnotes';
/** The empty text row's hint: "Type something." (2.1.296) or "Type something else" (2.1.348). */
const typeHint = (text: string) => /^Typesomething(?:else)?\.?/.test(squash(text));

/** How far in a form's own rows and hints start; a side view's start further right. */
const EDGE = 8;
const leftEdge = (line: string) => line.length - line.trimStart().length <= EDGE;
/** A numbered row of the form itself (not a side view's list), from the left edge. */
const formRow = (line: string) => (leftEdge(line) ? ROW.exec(line) : null);

/** The question form at the bottom of `lines` (prompt already ruled out), or null. */
export function readForm(lines: string[], height?: number): QuestionForm | null {
  const filled = lines.map((line, i) => (line.trim() ? i : -1)).filter((i) => i >= 0);
  if (!filled.length) return null;
  const tail = filled.slice(-3);
  let footAt = tail.find((i) => leftEdge(lines[i]) && FOOTER.test(lines[i]));
  // No hints drawn (a capture cut there): only a review, its rows at the very bottom.
  if (footAt === undefined) {
    const last = filled.at(-1)!;
    const bottom = formRow(lines[last]);
    const submit = lines
      .slice(Math.max(0, last - 3), last + 1)
      .some((line) => /^Submitanswers?/i.test(squash(formRow(line)?.[4] ?? '')));
    if (!bottom || !submit) return null;
    footAt = last + 1;
  }
  // Up from the footer to the form's top rule. An inner rule (2.1.296's "Chat about this"
  // below it) has no option above it yet: go on past it.
  let top = footAt;
  for (let i = footAt - 1; i >= 0 && footAt - i < 160; i--) {
    const line = lines[i];
    if (RULE.test(line)) {
      const seen = lines.slice(i + 1, footAt).some((l) => {
        const m = formRow(l);
        return !!m && !/^Chataboutthis/.test(squash(m[4]));
      });
      if (seen) break;
    }
    top = i;
  }
  const region = lines.slice(top, footAt);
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
  const rows: FormRow[] = own.map(({ m }) => ({
    number: Number(m[2]),
    cursor: m[1].includes('❯'),
    ...(m[3] !== undefined ? { checked: m[3] !== ' ' } : {}),
    text: m[4].trim(),
  }));
  // Numbered 1, 2, 3 … in order, or it is not a form read here.
  if (rows.some((row, i) => row.number !== i + 1)) return null;
  const head = squash(region.slice(0, own[0].i).join('\n'));
  const notesLine = region.map((line) => NOTES.exec(line)).findLast((m) => !!m);
  const notes = notesLine ? squash(notesLine[1].split(/\s{3,}|│/)[0]) : undefined;
  return {
    lines: region,
    head,
    rows,
    submitFocus: region.some((line) => leftEdge(line) && SUBMIT_FOCUS.test(line)),
    review: rows.some((row) => /^Submitanswers?/i.test(squash(row.text))),
    footer: lines
      .slice(footAt, (filled.at(-1) ?? footAt) + 1)
      .join(' ')
      .toLowerCase(),
    ...(notes !== undefined ? { notes: notes === NOTES_HINT ? '' : notes } : {}),
    ...(height ? { height } : {}),
  };
}

/** The longest start of `needle` found anywhere in `hay`. */
function prefixIn(needle: string, hay: string): number {
  let lo = 0;
  let hi = needle.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (hay.includes(needle.slice(0, mid))) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Enough of a question to tell it is the one drawn, when not all of it fits. */
const ENOUGH = 10;

/**
 * Which question of the request the form shows: the one whose text starts the most of what is
 * drawn above the rows (at least ENOUGH characters of it, or all of a shorter one), ahead of every
 * other. -1: none, or two that cannot be told apart.
 */
export function shownQuestion(form: QuestionForm, r: QRequest): number {
  if (form.review) return -1;
  const scores = r.questions.map((q) => {
    const text = squash(q.question);
    const n = prefixIn(text, form.head);
    return n >= Math.min(text.length, ENOUGH) && n > 0 ? n : 0;
  });
  const best = Math.max(...scores);
  if (best <= 0 || scores.filter((s) => s === best).length !== 1) return -1;
  return scores.indexOf(best);
}

/** The form's review lists this request: each question's `header:` (2.1.348) or its text. */
export function reviewShows(form: QuestionForm, r: QRequest): boolean {
  if (!form.review) return false;
  return r.questions.every((q) => {
    const header = q.header ? squash(q.header) : '';
    if (header && form.head.includes(`${header}:`)) return true;
    const text = squash(q.question);
    return prefixIn(text, form.head) >= Math.min(text.length, ENOUGH);
  });
}

/** The form is about this request (a question of it, or its review). */
export const formShows = (form: QuestionForm, r: QRequest) =>
  shownQuestion(form, r) >= 0 || reviewShows(form, r);

/** Claude Code draws a single-select question with option previews side by side (2.1.322). */
export const previewLayout = (q: RequestQuestion) =>
  !q.multiSelect && q.options.some((o) => o.preview !== undefined || !!o.previewCut);

/** The words the text row takes: one line, control characters dropped. */
export const oneLine = (text: string) =>
  text
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Each question's answer as Claude Code records it: a label, labels joined by `, `, or words. */
export function expectedAnswers(r: QRequest, answers: QuestionAnswer[]): string[][] {
  return r.questions.map((q, qi) => {
    const a = answers[qi];
    if ('other' in a) return [oneLine(a.other)];
    return [...new Set(a.options)].sort((x, y) => x - y).map((i) => q.options[i].label);
  });
}

/** Ways a multi-select answer may be joined (the order rows were ticked is not certain). */
function orders(labels: string[]): string[] {
  if (labels.length <= 1) return [labels.join('')];
  if (labels.length > 5) return [labels.join(', ')];
  return labels.flatMap((first, i) =>
    orders([...labels.slice(0, i), ...labels.slice(i + 1)]).map((rest) => `${first}, ${rest}`),
  );
}

/**
 * The tool result Claude Code recorded holds exactly this choice (`toolUseResult.answers`: each
 * question's text to its answer). null when the record does not say (another shape, no answers).
 */
export function recordedAnswers(
  r: QRequest,
  answers: QuestionAnswer[],
  result: unknown,
): boolean | null {
  const got = (result as { answers?: unknown } | null)?.answers;
  if (!got || typeof got !== 'object') return null;
  const map = got as Record<string, unknown>;
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  const want = expectedAnswers(r, answers);
  return r.questions.every((q, qi) => {
    const value = map[q.question];
    if (typeof value !== 'string') return false;
    return orders(want[qi]).some((joined) => norm(joined) === norm(value));
  });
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

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const digit = (n: number): PromptKey => {
  const key = DIGITS[n - 1];
  if (!key) throw new Stop('ambiguous');
  return key;
};

type Seen = { kind: 'form'; form: QuestionForm } | { kind: 'gone' } | { kind: 'unreadable' };

/** The steps of one answer: every key after `proceed()`, every outcome read off the screen. */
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

  async press(key: PromptKey) {
    if (!(await this.proceed())) throw new Stop('lost');
    this.pressed = true;
    await this.host.press([key]);
  }

  async type(text: string) {
    if (!(await this.proceed())) throw new Stop('lost');
    this.pressed = true;
    await this.host.type(text);
  }

  /** The form showing question `qi` (not the review). */
  question(qi: number) {
    return (seen: Seen) =>
      seen.kind === 'form' && !seen.form.review && shownQuestion(seen.form, this.r) === qi
        ? seen.form
        : null;
  }
}

const rowOf = (form: QuestionForm, n: number) => form.rows.find((row) => row.number === n);
const cursorOn = (form: QuestionForm, n: number) => !!rowOf(form, n)?.cursor;
/** Notes typed beside a preview go to Claude with the answer: never sent unseen from here. */
const notesFree = (form: QuestionForm) => !form.notes;

/** Validates the choice against the request before any key. */
function checkChoice(r: QRequest, answers: QuestionAnswer[]) {
  if (answers.length !== r.questions.length) throw new Stop('bad-choice');
  r.questions.forEach((q, qi) => {
    // A digit per row: the text row's number must be a single digit too.
    if (q.options.length + 1 > DIGITS.length) throw new Stop('ambiguous');
    const a = answers[qi];
    if ('other' in a) {
      if (!oneLine(a.other) || q.multiSelect || previewLayout(q)) throw new Stop('bad-choice');
      return;
    }
    const picks = [...new Set(a.options)];
    if (!picks.length || picks.some((i) => !Number.isInteger(i) || i < 0 || i >= q.options.length))
      throw new Stop('bad-choice');
    if (!q.multiSelect && picks.length !== 1) throw new Stop('bad-choice');
  });
  // Questions told apart by their text: none may start another.
  const texts = r.questions.map((q) => squash(q.question));
  if (texts.some((a, i) => !a || texts.some((b, j) => i !== j && b.startsWith(a))))
    throw new Stop('ambiguous');
}

/** After the last question: the review is submitted once it lists exactly these answers. */
async function submitReview(s: Steps, r: QRequest, answers: QuestionAnswer[]) {
  const want = expectedAnswers(r, answers);
  const review = await s.until((seen) =>
    seen.kind === 'form' && seen.form.review ? seen.form : null,
  );
  // Every answer is on the review, under its own header where the review names them (2.1.348
  // `header:  answer`); only the start of each, a long one may wrap or run under a side pane.
  const start = (text: string) => squash(text).slice(0, 8);
  const lists = r.questions.every((q, qi) => {
    const header = q.header ? squash(q.header) : '';
    const [first, ...rest] = want[qi].map(start);
    const at = header ? review.head.indexOf(`${header}:${first}`) : -1;
    if (header && review.head.includes(`${header}:`) && at < 0) return false;
    return [first, ...rest].every((label) => review.head.includes(label));
  });
  if (!lists) throw new Stop('unverified');
  const submit = review.rows.filter((row) => /^Submitanswers?/i.test(squash(row.text)));
  if (submit.length !== 1) throw new Stop('unverified');
  await s.press(digit(submit[0].number));
}

/** After a pick on question `qi`: the next question, the review, or (a lone one) Claude. */
async function moveOn(s: Steps, r: QRequest, answers: QuestionAnswer[], qi: number) {
  const last = r.questions.length - 1;
  if (qi < last) {
    await s.until(s.question(qi + 1));
    return;
  }
  const next = await s.until((seen) =>
    seen.kind === 'gone' || seen.kind === 'unreadable'
      ? 'done'
      : seen.form.review
        ? 'review'
        : r.questions.length === 1 && seen.form.submitFocus
          ? 'submit'
          : null,
  );
  if (next === 'review') await submitReview(s, r, answers);
  else if (next === 'submit') {
    // A lone multi-select question: the marker on `Submit`, nothing else changed.
    const form = await s.until(s.question(qi));
    if (!form.submitFocus) throw new Stop('unverified');
    await s.press('Enter');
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
    // From the first question, as the form opens: elsewhere (another tab, the review) the person
    // is answering in the terminal.
    const start = await s.look();
    if (start.kind === 'unreadable') throw new Stop('unreadable');
    if (start.kind !== 'form') throw new Stop('changed');
    if (start.form.review || shownQuestion(start.form, r) !== 0) throw new Stop('partial');
    for (let qi = 0; qi < r.questions.length; qi++) {
      const q = r.questions[qi];
      const a = answers[qi];
      const form = await s.until(s.question(qi));
      if (!notesFree(form)) throw new Stop('notes');
      if ('other' in a) {
        const n = q.options.length + 1;
        await s.press(digit(n));
        // The marker on the text row, and nothing typed there yet (else it would be added to).
        const row = await s.until((seen) => {
          const f = s.question(qi)(seen);
          return f && cursorOn(f, n) ? rowOf(f, n)! : null;
        });
        if (!typeHint(row.text)) throw new Stop('partial');
        const text = oneLine(a.other);
        await s.type(text);
        const want = squash(text);
        await s.until((seen) => {
          const f = s.question(qi)(seen);
          const shown = f && cursorOn(f, n) ? squash(rowOf(f, n)!.text) : '';
          // Its start at least: a long answer wraps, a side pane may follow it.
          return shown && prefixIn(want, shown) >= Math.min(want.length, 8) ? true : null;
        });
        await s.press('Enter');
        await moveOn(s, r, answers, qi);
        continue;
      }
      const picks = [...new Set(a.options)].sort((x, y) => x - y);
      if (!q.multiSelect) {
        const n = picks[0] + 1;
        if (previewLayout(q)) {
          // Beside previews a digit only moves: Enter picks the row it moved to.
          await s.press(digit(n));
          await s.until((seen) => {
            const f = s.question(qi)(seen);
            return f && cursorOn(f, n) && notesFree(f) ? true : null;
          });
          await s.press('Enter');
        } else await s.press(digit(n));
        await moveOn(s, r, answers, qi);
        continue;
      }
      // Multi-select: a digit toggles its row; only rows that differ are pressed.
      for (let oi = 0; oi < q.options.length; oi++) {
        const n = oi + 1;
        const want = picks.includes(oi);
        const now = await s.until((seen) => {
          const f = s.question(qi)(seen);
          return f ? rowOf(f, n) : null;
        });
        if (now.checked === undefined) throw new Stop('unverified');
        if (now.checked === want) continue;
        await s.press(digit(n));
        await s.until((seen) => {
          const f = s.question(qi)(seen);
          return f && rowOf(f, n)?.checked === want ? true : null;
        });
      }
      // Exactly the picked rows ticked (the text row left alone), then on.
      const ticked = await s.until(s.question(qi));
      const boxes = q.options.map((_, oi) => rowOf(ticked, oi + 1)?.checked);
      if (boxes.some((box, oi) => box !== picks.includes(oi))) throw new Stop('unverified');
      await s.press('Right');
      await moveOn(s, r, answers, qi);
    }
    return { status: 'submitted' };
  } catch (e) {
    if (e instanceof Stop) return { status: 'refused', reason: e.reason, pressed: s.pressed };
    throw e;
  }
}

/**
 * "Chat about this" (2.1.296–2.1.322; not drawn by 2.1.348): only from a form nothing was chosen
 * on, by the row's own digit. Its words go in the chat afterwards.
 */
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
    const form = start.form;
    const chat = chatRow(form);
    if (!chat) throw new Stop('bad-choice');
    if (!notesFree(form)) throw new Stop('notes');
    // Answers so far go along with it: only an untouched form.
    const answered = r.questions.some(
      (q) =>
        !!q.header &&
        (form.head.includes(`${squash(q.header)}✔`) || form.head.includes(`☒${squash(q.header)}`)),
    );
    if (answered || form.rows.some((row) => row.checked)) throw new Stop('partial');
    await s.press(digit(chat.number));
    return { status: 'submitted' };
  } catch (e) {
    if (e instanceof Stop) return { status: 'refused', reason: e.reason, pressed: s.pressed };
    throw e;
  }
}

/** The form's numbered "Chat about this" row (an unnumbered one is not pressed from here). */
export const chatRow = (form: QuestionForm) =>
  form.rows.find((row) => /^Chataboutthis$/.test(squash(row.text).slice(0, 13)));
