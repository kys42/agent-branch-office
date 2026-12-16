import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseStyledScreen } from '../desktop/composer/index.js';
import { cells } from '../desktop/composer/screen.js';
import {
  claudeCodePrompts,
  claudeTarget,
  signalledTarget,
  parseDialog,
  formShows,
  labelShown,
  questionShown,
  screenText,
  showsExactly,
  recordIn,
  recordedAnswers,
  reviewEntries,
  reviewShows,
  shownQuestion,
  type ClaudeTargetDeps,
  type Dialog,
  type QuestionForm,
} from '../desktop/prompts/index.js';
import { answerRequest, inspectPrompt } from '../desktop/answers.js';
import { throughOffice } from './fixtures/office-dialog.js';
import { CLAUDE_SIGNAL_SETTINGS } from '../desktop/prompts/claude-signals.js';
import { SIGNALS_ENV } from '../desktop/terminal-host.js';
import type { LiveTerminal, RunOptions } from '../desktop/terminals.js';
import { inputRequest } from '../server/adapters/requests.js';
import type { AskingEvent } from '../src/shared/requests.js';
import type { InputRequest } from '../src/shared/types.js';
import { setLocale } from '../src/shared/i18n/index.js';
// These tests assert the original Korean copy.
process.env.AGENT_OFFICE_LOCALE = 'ko';
setLocale('ko');

/*
 * #513: AskUserQuestion answered by the call's own order — digits, → and Enter — with the
 * screen only as a guard. Fixtures `q348-*` were captured from Claude Code 2.1.348 in a
 * disposable tmux pane at 140, 80 and 50 columns (docs/development/TERMINAL.md); `q513-*` are the
 * side-pane screens of the report. The simulator below draws and reacts as measured there.
 */

const FIXTURES = path.join(import.meta.dirname, 'fixtures', 'prompts');
const styled = (name: string) =>
  parseStyledScreen(readFileSync(path.join(FIXTURES, `${name}.e.txt`), 'utf8'));
const plainScreen = (name: string) => ({
  text: readFileSync(path.join(FIXTURES, `${name}.plain.txt`), 'utf8'),
});

type Option = { label: string; description?: string };
type Question = { question: string; header: string; multiSelect: boolean; options: Option[] };

/** The four questions of the measured form (the report's shape: long Korean text, descriptions). */
const DEPLOY: Question = {
  header: '배포 방식',
  multiSelect: false,
  question:
    '이번 변경을 운영 서비스에 반영할 때 어떤 방식으로 진행하는 것이 좋을까요? 사용자 영향이 가지 않도록 단계적으로 나누어 반영하는 방법과 한 번에 반영하는 방법 중에서 골라 주세요.',
  options: [
    {
      label: '단계적 배포 (Recommended)',
      description:
        '카나리 서버에 먼저 반영하고 지표를 본 뒤 전체로 넓혀요. 시간이 조금 더 걸리지만 문제가 생겨도 영향 범위가 작아요.',
    },
    {
      label: '한 번에 배포',
      description: '모든 서버에 동시에 반영해요. 빠르지만 문제가 생기면 되돌리는 범위가 커요.',
    },
    {
      label: '다음 주로 미루기',
      description: '이번 주에는 반영하지 않고 다음 정기 배포 때 함께 나가요.',
    },
  ],
};
const CHECKS: Question = {
  header: '검증 항목',
  multiSelect: true,
  question:
    '배포 전에 반드시 확인해야 할 검증 항목을 모두 골라 주세요. 여러 개를 고를 수 있고, 고르지 않은 항목은 이번 배포에서는 건너뛰게 됩니다.',
  options: [
    { label: '단위 테스트', description: '전체 단위 테스트를 다시 돌려요.' },
    { label: '부하 테스트', description: '운영과 비슷한 트래픽으로 30분간 부하를 걸어 봐요.' },
    {
      label: '보안 점검 (Recommended)',
      description: '의존성 취약점과 비밀 값 노출 여부를 확인해요.',
    },
  ],
};
const CHANNEL: Question = {
  header: '알림 채널',
  multiSelect: false,
  question:
    '배포가 끝난 뒤 결과를 어디로 알려 드릴까요? 팀 전체가 보는 채널과 담당자에게만 가는 개인 메시지 중에서 하나를 골라 주세요.',
  options: [
    { label: '팀 채널', description: '팀 전체가 보는 채널에 요약을 올려요.' },
    { label: '개인 메시지', description: '담당자에게만 따로 알려요.' },
  ],
};
const OWNER: Question = {
  header: '담당자',
  multiSelect: false,
  question: '배포 중에 문제가 생기면 누가 먼저 대응할까요?',
  options: [
    { label: '백엔드 당번 (Recommended)', description: '이번 주 백엔드 당번이 먼저 봐요.' },
    { label: '작성자 본인', description: '변경을 만든 사람이 직접 대응해요.' },
    { label: '인프라 팀', description: '인프라 팀에 바로 넘겨요.' },
  ],
};
const FOUR = { questions: [DEPLOY, CHECKS, CHANNEL, OWNER] };
const FOUR_B = { questions: [DEPLOY, CHANNEL, OWNER, CHECKS] };
const ONE = {
  questions: [{ ...DEPLOY, options: DEPLOY.options.slice(0, 2) }],
};
const ONE_MULTI = { questions: [CHECKS] };
const ALL = [{ options: [1] }, { options: [0] }, { options: [0] }, { options: [0] }];
const request = (input: { questions: unknown[] }) =>
  inputRequest('AskUserQuestion', input) as Extract<InputRequest, { kind: 'question' }>;
const asForm = (d: unknown) => d as Extract<Dialog, { kind: 'question' | 'review' }>;
const cursorRow = (f: QuestionForm) => f.rows.find((r) => r.cursor)?.number;
const boxes = (f: QuestionForm) => f.rows.map((r) => r.checked);

// ── The captured screens ─────────────────────────────────────────────────────────────────────

test('2.1.348 captures: the form, its question, rows, boxes and review read the same plain and styled', () => {
  const four = request(FOUR);
  const expect: [string, ReturnType<typeof request>, string, number, number | undefined][] = [
    // name, request, kind, shown question (-1 review), marker row
    ['m1-q4-open-140', four, 'question', 0, 1],
    ['m2-q1-digit2', four, 'question', 1, 1],
    ['m4-q2-digit3', four, 'question', 1, 1],
    ['m5-q2-right', four, 'question', 2, 1],
    ['m6-q3-digit3', four, 'question', 2, 3],
    ['m7-q3-typed', four, 'question', 2, 3],
    ['m8-q3-enter', four, 'question', 3, 1],
    ['m9-q4-digit1-review', four, 'review', -1, 1],
    ['n1-q1-open-80', request(ONE), 'question', 0, 1],
    ['p1-q1m-open-80', request(ONE_MULTI), 'question', 0, 1],
    ['p3-q1m-right', request(ONE_MULTI), 'question', 0, undefined],
    ['s1-q4b-open-80', request(FOUR_B), 'question', 0, 1],
    ['s6-review', request(FOUR_B), 'review', -1, 1],
    ['t1-q4-open-50', four, 'question', 0, 1],
    ['t2-q1-digit4', four, 'question', 0, 4],
    ['t3-q1-pasted', four, 'question', 0, 4],
    ['t8-review-50', four, 'review', -1, 1],
  ];
  for (const [name, r, kind, shown, marker] of expect)
    for (const screen of [styled(`q348-${name}`), plainScreen(`q348-${name}`)]) {
      const d = asForm(parseDialog(screen));
      assert.equal(d.kind, kind, name);
      assert.equal(shownQuestion(d, r), shown, name);
      assert.equal(reviewShows(d, r), kind === 'review', name);
      assert.equal(cursorRow(d), marker, name);
      // The call is identified on every step: the card stays answerable.
      assert.equal(
        claudeCodePrompts.identify(d, [{ id: 'q', tool: 'AskUserQuestion', input: r }]).status,
        'one',
        name,
      );
    }
  // Multi-select boxes as toggled by digits (the marker stays on row 1).
  assert.deepEqual(boxes(asForm(parseDialog(styled('q348-m4-q2-digit3')))), [
    true,
    false,
    true,
    false,
  ]);
  assert.deepEqual(boxes(asForm(parseDialog(styled('q348-p2-q1m-digits')))), [
    false,
    true,
    true,
    false,
  ]);
  // A lone multi-select question after →: the marker on `Submit`.
  assert.equal(asForm(parseDialog(styled('q348-p3-q1m-right'))).submitFocus, true);
  assert.equal(asForm(parseDialog(styled('q348-p2-q1m-digits'))).submitFocus, false);
  // Typed words show in the text row (pasted at 50 columns too).
  assert.equal(
    asForm(parseDialog(styled('q348-t3-q1-pasted'))).rows[3].text,
    '카나리 없이 절반씩 두 번에 나눠서',
  );
  // After the review's digit: the prompt, no dialog.
  assert.equal(parseDialog(styled('q348-m10-review-digit1')).kind, 'closed');
});

test('#513: the measured form was never identified before (its `Ask` tab bar read as the question)', () => {
  // The cause of the report: the old reader took `Ask  배포 방식 …` as part of the question text,
  // so it never equalled the call and the card disabled every option. Now it is identified.
  const d = asForm(parseDialog(styled('q348-m1-q4-open-140')));
  assert.ok(d.head.startsWith('Ask배포방식'));
  const r = request(FOUR);
  assert.equal(shownQuestion(d, r), 0);
});

test('Side panes, hard-wrapped lines and wide characters never decide: the report’s screens read', () => {
  const Q = (emoji = false) =>
    request({
      questions: [
        {
          question: emoji
            ? "✅ 업무일지를 모을 때 '내 페이지'로 분류된 104개 문서는 어떻게 처리할까요? 지금은 모두 크롤링 대상입니다."
            : "업무일지를 모을 때 '내 페이지'로 분류된 104개 문서는 어떻게 처리할까요? 지금은 모두 크롤링 대상에 들어 있습니다.",
          header: '내 페이지',
          multiSelect: false,
          options: [{ label: 'a' }, { label: 'b' }, { label: 'c' }],
        },
        {
          question: '타인 업무일지는 어디까지 모을까요?',
          header: '타인 업무일지',
          multiSelect: false,
          options: [{ label: 'x' }, { label: 'y' }, { label: 'z' }],
        },
      ],
    });
  for (const [name, emoji] of [
    ['q513-pane-narrow', false],
    ['q513-pane-boxes', false],
    ['q513-pane-shifted', true],
    ['q513-other-pane', false],
    ['q513-left-wrap', false],
  ] as const) {
    const d = asForm(parseDialog(plainScreen(name)));
    assert.equal(d.kind, 'question', name);
    // The dialog's own four rows (the side view's numbered lists are not rows of the form).
    assert.deepEqual(
      d.rows.map((r) => r.number),
      [1, 2, 3, 4],
      name,
    );
    assert.equal(cursorRow(d), 1, name);
    assert.equal(shownQuestion(d, Q(emoji)), 0, name);
  }
});

test('Older forms (2.1.296 list, review without hints) are still identified', () => {
  const color = request({
    questions: [
      {
        question: 'Pick a color',
        header: 'Color',
        multiSelect: false,
        options: [{ label: 'Red' }, { label: 'Green' }, { label: 'Blue' }],
      },
    ],
  });
  const two = request({
    questions: [
      color.questions[0],
      {
        question: 'Pick a size',
        header: 'Size',
        multiSelect: false,
        options: [{ label: 'Small' }, { label: 'Medium' }, { label: 'Large' }],
      },
    ],
  });
  const open = asForm(parseDialog(styled('a2-q-open')));
  assert.equal(open.kind, 'question');
  assert.equal(shownQuestion(open, color), 0);
  const review = asForm(parseDialog(styled('c5-review')));
  assert.equal(review.kind, 'review');
  assert.equal(reviewShows(review, two), true);
  // Every capture of every kind still reads as before: plans and permission prompts unchanged.
  const kinds = Object.fromEntries(
    readdirSync(FIXTURES)
      .filter((f) => f.endsWith('.e.txt') && !f.startsWith('q348'))
      .map((f) => [f.slice(0, -6), parseDialog(styled(f.slice(0, -6))).kind]),
  );
  assert.equal(kinds['d1-open'], 'plan');
  assert.equal(kinds['e2-open'], 'permission');
  assert.equal(kinds['f1-write-open'], 'permission');
  assert.equal(kinds['m-fetch'], 'permission');
  assert.equal(kinds['b2-space'], 'question');
});

// ── The recorded result ──────────────────────────────────────────────────────────────────────

test('The recorded answers must be exactly the choice (multi-select in any order)', () => {
  const r = request(FOUR);
  // As recorded by 2.1.348 for the measured run.
  const record = {
    questions: FOUR.questions,
    answers: {
      [DEPLOY.question]: '한 번에 배포',
      [CHECKS.question]: '단위 테스트, 보안 점검 (Recommended)',
      [CHANNEL.question]: '운영 채널과 담당자 둘 다',
      [OWNER.question]: '백엔드 당번 (Recommended)',
    },
    annotations: {},
  };
  const choice = [
    { options: [1] },
    { options: [2, 0] },
    { other: '운영 채널과 담당자 둘 다' },
    { options: [0] },
  ];
  assert.equal(recordedAnswers(r, choice, record), true);
  // Ticked in another order: the same set.
  assert.equal(
    recordedAnswers(r, choice, {
      answers: { ...record.answers, [CHECKS.question]: '보안 점검 (Recommended), 단위 테스트' },
    }),
    true,
  );
  assert.equal(
    recordedAnswers(r, choice, { answers: { ...record.answers, [OWNER.question]: '인프라 팀' } }),
    false,
  );
  assert.equal(
    recordedAnswers(r, choice, { answers: { [DEPLOY.question]: '한 번에 배포' } }),
    false,
  );
  // No answers in the record (another shape): it does not say.
  assert.equal(recordedAnswers(r, choice, { result: 'ok' }), null);
  assert.equal(recordedAnswers(r, choice, null), null);
  // Read from the transcript by the exact call id.
  const text = jsonl([resultRecord('toolu_q', record), resultRecord('other', { answers: {} })]);
  assert.deepEqual(recordIn(text, 'toolu_q'), record);
  // No result for the call yet: undefined (a result without a record: null).
  assert.equal(recordIn(text, 'missing'), undefined);
});

// ── A simulated Claude Code 2.1.348 form (measured drawing and keys) ─────────────────────────

/** Terminal columns: Hangul, CJK and full-width forms take two (`\0`: the tab bar's 3-space gap). */
const cols = (text: string) =>
  [...text].reduce(
    (n, c) => n + (c === '\u0000' ? 3 : /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/.test(c) ? 2 : 1),
    0,
  );
const padCols = (text: string, width: number) => text + ' '.repeat(Math.max(0, width - cols(text)));
function wrapCols(text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (!line) line = word;
    else if (cols(line) + 1 + cols(word) <= width) line += ' ' + word;
    else {
      out.push(line);
      line = word;
    }
  }
  return line ? [...out, line] : out;
}

class Form348 {
  /** The pane's width: the tab bar, the question, descriptions and the review wrap at it. */
  width = 140;
  /** A side pane at the right, behind a `│` at column `width` (its own numbered list, hints). */
  pane = false;
  /** Screens drawn late: this many reads after a key still show the screen before it. */
  lag = 0;
  /** Keys as received, and what was recorded when it closed. */
  keys: string[] = [];
  recorded: Record<string, string> | null = null;
  /** Tests change the form mid-way. */
  onKey?: (form: Form348) => void;
  /** A screen drawn instead of the form (another dialog, garbage). */
  replaced: string | null = null;
  /** The next this many reads show a frame without the form (a redraw caught midway). */
  blank = 0;
  /** Called on every read, with the reads since the last key. */
  onRead?: (form: Form348, reads: number) => void;
  /** Multi-select text rows drawn ticked (`[✔] Type something else`). */
  textTicked: boolean[] = [];
  /** Typed words drawn without their last character (a paste the row took only in part). */
  dropLast = false;
  /** A lone question still goes through the review (as 2.1.296 does after `Submit`). */
  loneReview = false;
  private reads = 0;
  private q = 0;
  private review = false;
  cursor: number[];
  private submitFocus = false;
  readonly picked: (number | null)[];
  readonly checked: boolean[][];
  readonly typed: string[];
  private stale: string | null = null;
  private staleReads = 0;
  constructor(readonly questions: Question[]) {
    this.cursor = questions.map(() => 0);
    this.picked = questions.map(() => null);
    this.checked = questions.map((q) => q.options.map(() => false));
    this.typed = questions.map(() => '');
  }
  get closed() {
    return this.recorded !== null;
  }
  get current() {
    return this.review ? -1 : this.q;
  }
  private lone() {
    return this.questions.length === 1;
  }
  private answered(i: number) {
    const q = this.questions[i];
    return q.multiSelect
      ? this.checked[i].some(Boolean) || !!this.typed[i]
      : this.picked[i] !== null || !!this.typed[i];
  }
  answerOf(i: number) {
    const q = this.questions[i];
    if (q.multiSelect)
      return q.options
        .filter((_, oi) => this.checked[i][oi])
        .map((o) => o.label)
        .join(', ');
    return this.picked[i] === q.options.length ? this.typed[i] : q.options[this.picked[i]!].label;
  }
  private close() {
    this.recorded = Object.fromEntries(
      this.questions.flatMap((q, i) => (this.answered(i) ? [[q.question, this.answerOf(i)]] : [])),
    );
  }
  private advance() {
    if (this.q < this.questions.length - 1) this.q++;
    else if (this.lone() && !this.loneReview) this.close();
    else this.review = true;
  }
  /** One key as a terminal sends it (tmux key names; bytes are mapped by the harness). */
  key(name: string) {
    this.keys.push(name);
    this.reads = 0;
    const before = this.render(true);
    this.press(name);
    if (this.lag) {
      this.stale = before;
      this.staleReads = this.lag;
    }
    this.onKey?.(this);
  }
  private press(name: string) {
    if (this.closed) return;
    const q = this.questions[this.q];
    const rows = q.options.length + 1;
    if (this.review) {
      if (name === '1' || (name === 'Enter' && this.cursor[0] >= 0)) this.close();
      if (name === '2') this.recorded = {};
      return;
    }
    const textRow = this.cursor[this.q] === q.options.length;
    if (/^[1-9]$/.test(name)) {
      const n = Number(name);
      if (n > rows) return;
      // In the text row a digit is typed (2.1.348: the row takes every printable key).
      if (textRow && !q.multiSelect && n !== rows) {
        this.typed[this.q] += name;
        return;
      }
      if (q.multiSelect) {
        if (n === rows) this.cursor[this.q] = n - 1;
        else this.checked[this.q][n - 1] = !this.checked[this.q][n - 1];
        return;
      }
      this.cursor[this.q] = n - 1;
      if (n === rows) return;
      this.picked[this.q] = n - 1;
      this.advance();
      return;
    }
    if (name === 'Right' || name === 'Left') {
      if (name === 'Right' && q.multiSelect && this.lone()) {
        this.submitFocus = true;
        return;
      }
      if (name === 'Right') this.advance();
      else if (this.q > 0) this.q--;
      return;
    }
    if (name === 'Enter') {
      if (this.submitFocus) {
        if (!this.loneReview) return this.close();
        this.submitFocus = false;
        this.review = true;
        return;
      }
      if (textRow) {
        if (!this.typed[this.q]) return;
        this.picked[this.q] = q.options.length;
        this.advance();
        return;
      }
      if (q.multiSelect) {
        this.checked[this.q][this.cursor[this.q]] = !this.checked[this.q][this.cursor[this.q]];
        return;
      }
      this.picked[this.q] = this.cursor[this.q];
      this.advance();
    }
  }
  /** Pasted words: into the text row when the marker is on it, else nowhere. */
  type(text: string) {
    this.keys.push(`type:${text}`);
    const q = this.questions[this.q];
    if (!this.review && this.cursor[this.q] === q.options.length) this.typed[this.q] += text;
    this.onKey?.(this);
  }
  /** What a read shows now. */
  render(fresh = false): string {
    if (!fresh) this.onRead?.(this, ++this.reads);
    if (!fresh && this.blank > 0) {
      this.blank--;
      return ['⏺ …', '─'.repeat(this.width)].join('\n');
    }
    if (!fresh && this.stale !== null && this.staleReads > 0) {
      this.staleReads--;
      return this.stale;
    }
    const text = this.replaced ?? this.draw();
    if (!this.pane) return text;
    return text
      .split('\n')
      .map(
        (line, i) =>
          `${padCols(line, this.width)}│ ${i % 4 === 1 ? `${(i % 3) + 1}. 패널 할 일` : i % 4 === 3 ? 'Enter to select · esc' : '메모 ✔ 보안 점검'}`,
      )
      .join('\n');
  }
  private draw(): string {
    const RULE = '─'.repeat(this.width);
    if (this.closed)
      return ['⏺ Answered.', RULE, '❯ ', RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)'].join('\n');
    const qs = this.questions;
    const chips = qs.map((q, i) => `${q.header}${this.answered(i) ? ' ✔' : ''}`);
    const bar = this.lone()
      ? [`  Ask · ${qs[0].header}`]
      : wrapCols(['Ask', ...chips, 'Submit'].join('   ').replace(/ {3}/g, '\u0000'), this.width - 2)
          .map((l) => l.replace(/\u0000/g, '   '))
          .map((l, i) => (i ? ` ${l}` : `  ${l}`));
    const footer = (words: string) => wrapCols(words, this.width - 2).map((l) => `  ${l}`);
    if (this.review) {
      const wide = Math.max(...qs.map((q) => cols(q.header)));
      return [
        '⏺ 정할 게 있어요.',
        RULE,
        ...bar,
        ...qs.flatMap((q, i) =>
          wrapCols(`${padCols(`${q.header}:`, wide + 2)} ${this.answerOf(i)}`, this.width - 4).map(
            (l, j) => (j ? `    ${l}` : `  ${l}`),
          ),
        ),
        '  ❯ 1. Submit answers',
        '    2. Cancel',
        ...footer(
          `↑/↓ to navigate · ${this.lone() ? '' : '←/→ to switch · '}enter to select · esc to cancel`,
        ),
      ].join('\n');
    }
    const q = qs[this.q];
    const c = this.cursor[this.q];
    const gutter = cols(q.question) > 76;
    const question = gutter
      ? wrapCols(q.question, this.width - 4).map((l) => `  │ ${l}`)
      : [`  ${q.question}`];
    const rows = q.options.flatMap((o, i) => {
      const box = q.multiSelect ? `[${this.checked[this.q][i] ? '✔' : ' '}] ` : '';
      const head = `  ${c === i && !this.submitFocus ? '❯' : ' '} ${i + 1}. ${box}${o.label}`;
      const indent = q.multiSelect ? 11 : 7;
      return [
        head,
        ...(o.description ? wrapCols(o.description, this.width - indent) : []).map(
          (l) => ' '.repeat(indent) + l,
        ),
      ];
    });
    const n = q.options.length + 1;
    const textRow = c === q.options.length;
    const typed = this.dropLast ? this.typed[this.q].slice(0, -1) : this.typed[this.q];
    const text = typed || 'Type something else';
    // Typed words wrap under the row, as Ink draws them.
    const [first, ...more] = wrapCols(text, this.width - 7);
    rows.push(
      `  ${textRow ? '❯' : ' '} ${n}. ${q.multiSelect ? `[${this.textTicked[this.q] ? '✔' : ' '}] ` : ''}${first}`,
      ...more.map((l) => `     ${l}`),
      ...(q.multiSelect
        ? [`  ${this.submitFocus ? '❯' : ' '}    ${this.lone() ? 'Submit' : 'Next'}`]
        : []),
    );
    const hints = textRow
      ? 'enter to submit · ctrl+g to edit in VS Code · esc to cancel'
      : this.submitFocus
        ? 'enter to confirm · esc to cancel'
        : `↑/↓ to navigate · ${this.lone() ? '' : '←/→ to switch · '}${q.multiSelect ? 'space to toggle' : 'enter to select'} · esc to cancel`;
    return [
      // What Claude wrote above the form (its scrollback may hold the questions too).
      `⏺ 확인할 것: ${qs.map((x) => x.question).join(' ')}`,
      RULE,
      ...bar,
      ...question,
      ...rows,
      ...footer(hints),
    ].join('\n');
  }
}

// ── Harness: tmux, Orca or the built-in terminal around the simulated form ──────────────────

const SID = '6dd9f1ee-30b0-4650-9b8f-6f2961115e8b';
const START = 'Tue Oct 13 06:41:08 2026';
const ORCA = 'term_205af179-74b5-4973-9cd8-0fb07bf63fa9';
type Use = { id: string; name: string; input: Record<string, unknown> };
const jsonl = (records: Record<string, unknown>[]) =>
  records.map((r) => JSON.stringify(r)).join('\n') + '\n';
const promptRecord = (text: string) => ({
  type: 'user',
  sessionId: SID,
  message: { role: 'user', content: text },
});
const usesRecord = (list: Use[]) => ({
  type: 'assistant',
  sessionId: SID,
  cwd: '/p',
  message: { role: 'assistant', content: list.map((u) => ({ type: 'tool_use', ...u })) },
});
const resultRecord = (id: string, toolUseResult?: unknown) => ({
  type: 'user',
  sessionId: SID,
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content: 'The user answered' }],
  },
  ...(toolUseResult !== undefined ? { toolUseResult } : {}),
});

type HostKind = 'tmux' | 'orca' | 'builtin';
interface Options {
  host?: HostKind;
  /** The record the transcript keeps for the result (default: what the form sent). */
  record?: (form: Form348) => unknown;
  /** Claude stops being in front of its terminal after this many keys. */
  loseAfter?: number;
  /** The record's status (default: waiting until the form closes). */
  status?: () => string;
  /** Screen reads that fail. */
  unreadable?: (form: Form348) => boolean;
  /** The transcript never shows the result (a lagging record). */
  noResult?: boolean;
  /** The transcript shows the result only after this many reads once the form closed. */
  lateResult?: number;
  /** The pane's height in rows (tmux and the built-in terminal report it). */
  height?: number;
  /** The call's result written after this many keys (closed elsewhere meanwhile). */
  closeAfter?: number;
  /**
   * The session's hooks (#513): the lines its signal file holds, as Claude Code 2.1.348 writes
   * them while the form is open and once it closed (each ends in a newline; a string: the file's
   * text as is). Absent: a host without signals.
   */
  hooks?: (form: Form348) => string[] | string;
  /** Called on every read of the record's result for the call (counts the reads). */
  onResult?: () => void;
  /** Called on every read of the transcript's end (counts them). */
  onTail?: () => void;
  /** Other calls of the question's reply, still open (they wait behind it). */
  also?: Use[];
}

/** A signal line as the hook command writes it (measured order of the pairs). */
const hookLine = (event: string, tool?: string, id?: string, session = SID) =>
  `v2 "session_id":"${session}" "hook_event_name":"${event}"` +
  (tool ? ` "tool_name":"${tool}"` : '') +
  (id ? ` "tool_use_id":"${id}"` : '');

/** What the real hook command writes for these events (Claude Code's JSON on its stdin). */
async function hookFile(events: object[]): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-hook-'));
  const file = path.join(dir, 'ao.log');
  try {
    const command = JSON.parse(CLAUDE_SIGNAL_SETTINGS).hooks.PreToolUse[0].hooks[0].command;
    for (const e of events)
      execFileSync('/bin/sh', ['-c', command], {
        input: JSON.stringify(e),
        env: { PATH: '/usr/bin:/bin', [SIGNALS_ENV]: file },
      });
    return readFileSync(file, 'utf8');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
/** The hooks of the measured flow: PreToolUse, PermissionRequest, then PostToolUse once closed. */
const askHooks = (form: Form348) => [
  hookLine('UserPromptSubmit'),
  hookLine('PreToolUse', 'AskUserQuestion', 'toolu_q'),
  hookLine('PermissionRequest', 'AskUserQuestion'),
  ...(form.closed ? [hookLine('PostToolUse', 'AskUserQuestion', 'toolu_q')] : []),
];

const BYTES: Record<string, string> = {
  '\x1b[A': 'Up',
  '\x1b[B': 'Down',
  '\x1b[C': 'Right',
  '\x1b[D': 'Left',
  '\r': 'Enter',
  ' ': 'Space',
};
/** Bytes a host wrote, as the form takes them: a paste, or one key per sequence. */
function feed(form: Form348, data: string) {
  if (data.startsWith('\x1b[200~')) return form.type(data.slice(6, -6));
  for (const key of data.match(/\x1b\[[ABCD]|./gs) ?? []) form.key(BYTES[key] ?? key);
}

async function harness(form: Form348, input: { questions: Question[] }, options: Options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-question-keys-'));
  const status = () =>
    options.status?.() ??
    (options.loseAfter !== undefined && form.keys.length >= options.loseAfter
      ? 'idle'
      : form.closed
        ? 'busy'
        : 'waiting');
  const screen = () => {
    if (options.unreadable?.(form)) throw new Error('busy redrawing');
    return form.render();
  };
  const record = () =>
    JSON.stringify({
      pid: 4242,
      sessionId: SID,
      procStart: START,
      status: status(),
      kind: 'interactive',
      updatedAt: 1000,
    });
  await writeFile(path.join(dir, '4242.json'), record());
  const calls: string[][] = [];
  let loaded = '';
  let lateReads = 0;
  const recorded = () => {
    options.onResult?.();
    return options.record
      ? options.record(form)
      : { questions: input.questions, answers: form.recorded, annotations: {} };
  };
  const deps: ClaudeTargetDeps = {
    sessionsDir: dir,
    codexHome: '/nonexistent',
    alive: () => true,
    bin: (name) => `/bin/${name}`,
    wait: async () => {
      await writeFile(path.join(dir, '4242.json'), record());
    },
    readTail: async () =>
      (options.onTail?.(), true) &&
      jsonl([
        promptRecord('please'),
        usesRecord([{ id: 'toolu_q', name: 'AskUserQuestion', input }, ...(options.also ?? [])]),
        ...((form.closed && !options.noResult && (lateReads += 1) > (options.lateResult ?? 0)) ||
        (options.closeAfter !== undefined && form.keys.length >= options.closeAfter)
          ? [resultRecord('toolu_q', recorded())]
          : []),
      ]),
    builtin: {
      sessions: async () => null,
      screen: async () => {
        const lines = screen().split('\n');
        return {
          lines,
          // The daemon's exact widths, as its screen read gives them.
          spans: lines.map((line) => cells(line)),
          faint: lines.map(() => []),
          cols: form.width,
          rows: options.height ?? 50,
          cursor: { x: 0, y: 0 },
          alternate: false,
        } as never;
      },
      write: async (_session: string, data: string) => {
        calls.push(['builtin', JSON.stringify(data)]);
        feed(form, data);
        await writeFile(path.join(dir, '4242.json'), record());
      },
      ...(options.hooks && {
        signals: async () => {
          const told = options.hooks!(form);
          return typeof told === 'string' ? told : told.map((l) => `${l}\n`).join('');
        },
      }),
    } as never,
    run: async (file: string, args: string[], run?: RunOptions) => {
      calls.push([file, ...args]);
      await writeFile(path.join(dir, '4242.json'), record());
      if (file === '/bin/ps') {
        if (args.includes('lstart=')) return `${START}\n`;
        if (args.includes('stat=,pgid=,tpgid=')) return 'S+ 4242 4242\n';
      }
      if (file === '/bin/tmux') {
        if (args.some((a) => a.startsWith('#{pane_in_mode}'))) return `0 ${options.height ?? 50}\n`;
        if (args.includes('capture-pane')) return screen();
        if (args.includes('load-buffer')) loaded = run?.input ?? '';
        if (args.includes('paste-buffer')) form.type(loaded);
        if (args.includes('send-keys'))
          for (const key of args.slice(args.indexOf('send-keys') + 3)) form.key(key);
      }
      if (file === '/bin/orca') {
        if (args[1] === 'read')
          return JSON.stringify({
            ok: true,
            result: {
              terminal: {
                tail: screen()
                  .split('\n')
                  .filter((l) => l.trim()),
                source: 'screen',
              },
            },
          });
        if (args[1] === 'send') {
          const text = args.find((a) => a.startsWith('--text='))?.slice(7) ?? '';
          feed(form, text);
          if (args.includes('--enter')) form.key('Enter');
          return JSON.stringify({ ok: true, result: { send: { accepted: true } } });
        }
      }
      return '';
    },
  };
  const host = options.host ?? 'tmux';
  const live: LiveTerminal = {
    process: { pid: 4242, sessionId: SID, procStart: START, status: status(), updatedAt: 1000 },
    host:
      host === 'orca'
        ? { kind: 'orca', handle: ORCA, title: 'claude' }
        : host === 'builtin'
          ? { kind: 'builtin', session: 'b1', label: 'agent-office' }
          : {
              kind: 'tmux',
              socket: '/private/tmp/tmux-501/default',
              pane: '%3',
              label: 'work:1.0',
            },
  };
  const target = await signalledTarget(live, '/tmp/x.jsonl', deps);
  return { target, calls, done: () => rm(dir, { recursive: true, force: true }) };
}

let asked = 0;
const asking = (r: InputRequest): AskingEvent => ({
  id: `toolu_q:tool${asked++}`,
  at: 1,
  kind: 'tool',
  text: 'tool',
  tool: 'AskUserQuestion',
  intent: 'request-input',
  callId: 'toolu_q',
  sourceRef: 'x',
  request: r,
});

async function answer(
  input: { questions: Question[] },
  answers: unknown[],
  setup: (form: Form348) => void = () => {},
  options: Options & { drawn?: Question[]; eventId?: string } = {},
) {
  // `drawn`: the form on screen asks other questions than the call (same text, other rows).
  const form = new Form348(options.drawn ?? input.questions);
  setup(form);
  const h = await harness(form, input, options);
  try {
    const r = request(input);
    const event = { ...asking(r), ...(options.eventId ? { id: options.eventId } : {}) };
    const view = await inspectPrompt(claudeCodePrompts, event, h.target, 'on');
    const result = await answerRequest(claudeCodePrompts, event, h.target, {
      eventId: event.id,
      kind: 'question',
      callId: 'toolu_q',
      answers,
    }).catch((e: Error) => e);
    return { result, form, view, calls: h.calls };
  } finally {
    await h.done();
  }
}
const message = (r: unknown) => (r instanceof Error ? r.message : `answered: ${JSON.stringify(r)}`);
const typedKeys = (form: Form348) => form.keys.map((k) => (k.startsWith('type:') ? 'type' : k));

// ── Answering ────────────────────────────────────────────────────────────────────────────────

test('The report’s form: digits, → and Enter in the call’s order, on tmux, Orca and the built-in terminal', async () => {
  for (const host of ['tmux', 'orca', 'builtin'] as const)
    for (const width of [140, 80, 50]) {
      const { result, form, view } = await answer(
        FOUR,
        [
          { options: [1] },
          { options: [0, 2] },
          { other: '운영 채널과 담당자 둘 다' },
          { options: [0] },
        ],
        (f) => (f.width = width),
        { host },
      );
      assert.equal(view.status, 'ready', `${host} ${width}`);
      assert.match((result as { message: string }).message, /에서 답했어요$/);
      // Exactly the measured sequence: pick 2 → toggle 1, 3 → next → text row, words, Enter →
      // pick 1 → the review's Submit.
      assert.deepEqual(
        typedKeys(form),
        ['2', '1', '3', 'Right', '3', 'type', 'Enter', '1', '1'],
        `${host} ${width}`,
      );
      assert.deepEqual(form.recorded, {
        [DEPLOY.question]: '한 번에 배포',
        [CHECKS.question]: '단위 테스트, 보안 점검 (Recommended)',
        [CHANNEL.question]: '운영 채널과 담당자 둘 다',
        [OWNER.question]: '백엔드 당번 (Recommended)',
      });
    }
});

test('A side pane and a lagging screen change nothing: each key waits for its step', async () => {
  const { result, form } = await answer(
    FOUR_B,
    [{ options: [0] }, { options: [1] }, { options: [1] }, { options: [0, 1] }],
    (f) => {
      f.pane = true;
      f.width = 80;
      f.lag = 2;
    },
  );
  assert.match(message(result), /에서 답했어요/);
  // The multi-select question last: → opens the review, its digit submits.
  assert.deepEqual(typedKeys(form), ['1', '2', '2', '1', '2', 'Right', '1']);
  assert.equal(form.recorded?.[CHECKS.question], '단위 테스트, 부하 테스트');
});

test('A lone question: its digit sends it; a lone multi-select: toggles, → onto Submit, Enter', async () => {
  const one = await answer(ONE, [{ options: [1] }]);
  assert.match(message(one.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(one.form), ['2']);
  const multi = await answer(ONE_MULTI, [{ options: [1, 2] }]);
  assert.match(message(multi.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(multi.form), ['2', '3', 'Right', 'Enter']);
  assert.equal(multi.form.recorded?.[CHECKS.question], '부하 테스트, 보안 점검 (Recommended)');
  const typed = await answer(ONE, [{ other: '절반씩 나눠서' }]);
  assert.match(message(typed.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(typed.form), ['3', 'type', 'Enter']);
});

test('Multi-select rows already ticked: picks ticked are kept, any other tick is left to the terminal', async () => {
  // A pick already ticked: only the missing pick is pressed.
  const kept = await answer(ONE_MULTI, [{ options: [0, 1] }], (f) => {
    f.checked[0][0] = true;
  });
  assert.match(message(kept.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(kept.form), ['2', 'Right', 'Enter']);
  // A row outside the picks ticked (someone is choosing in the terminal): nothing pressed.
  const other = await answer(ONE_MULTI, [{ options: [0] }], (f) => {
    f.checked[0][0] = true;
    f.checked[0][2] = true;
  });
  assert.match(message(other.result), /이미 고르던 답이 있어요/);
  assert.deepEqual(other.form.keys, []);
});

test('Not from the first question, or into a text row that holds words: left to the terminal', async () => {
  const later = await answer(
    FOUR,
    [{ options: [1] }, { options: [0] }, { options: [0] }, { options: [0] }],
    (f) => f.key('2'),
  );
  assert.match(message(later.result), /이미 고르던 답이 있어요/);
  assert.deepEqual(typedKeys(later.form), ['2']);
  const words = await answer(ONE, [{ other: '새 답' }], (f) => {
    f.typed[0] = '쓰던 글';
  });
  assert.match(message(words.result), /이미 고르던 답이 있어요/);
  // Not even the text row's digit: nothing goes near the old words.
  assert.deepEqual(typedKeys(words.form), []);
  assert.equal(words.form.typed[0], '쓰던 글');
  assert.equal(words.form.closed, false);
});

test('A step that does not show stops at once: nothing more is pressed, and it says keys went in', async () => {
  // The form is replaced by another dialog after the first pick.
  const changed = await answer(
    FOUR,
    [{ options: [1] }, { options: [0] }, { options: [0] }, { options: [0] }],
    (f) => {
      f.onKey = (x) => {
        if (x.keys.length === 1)
          x.replaced = [
            '─'.repeat(140),
            ' Bash command',
            ' ls',
            ' Do you want to proceed?',
            ' ❯ 1. Yes',
            '   2. No',
            '',
            ' Esc to cancel · Tab to amend',
          ].join('\n');
      };
    },
  );
  assert.match(message(changed.result), /터미널을 확인해 주세요/);
  assert.deepEqual(typedKeys(changed.form), ['2']);
  // A digit that does nothing (the form ignores it): unverified, no further key.
  const ignored = await answer(
    FOUR,
    [{ options: [1] }, { options: [0] }, { options: [0] }, { options: [0] }],
    (f) => {
      const press = f.key.bind(f);
      f.key = (name) => {
        f.keys.push(name);
        if (name !== '2') press(name);
      };
    },
  );
  assert.match(message(ignored.result), /제대로 반영되지 않아/);
  assert.match(message(ignored.result), /이미 일부 키를 눌렀으니/);
  assert.deepEqual(ignored.form.keys, ['2']);
});

test('The review must list the chosen answers before its Submit digit', async () => {
  const { result, form } = await answer(
    FOUR,
    [{ options: [1] }, { options: [0] }, { options: [0] }, { options: [0] }],
    (f) => {
      f.onKey = (x) => {
        // Something else answered the last question meanwhile.
        if (x.current === -1 && x.picked[3] === 0) x.picked[3] = 2;
      };
    },
  );
  assert.match(message(result), /제대로 반영되지 않아/);
  assert.equal(form.closed, false);
  assert.equal(form.keys.includes('Enter'), false);
});

test('The record decides: a different recorded answer is never reported as done', async () => {
  const { result } = await answer(ONE, [{ options: [1] }], () => {}, {
    record: () => ({ answers: { [ONE.questions[0].question]: '단계적 배포 (Recommended)' } }),
  });
  assert.match(message(result), /기록된 답이 고른 답과 달라요/);
  // No answers in the record (a rejection, another shape): sent, but not shown to hold.
  const other = await answer(ONE, [{ options: [1] }], () => {}, { record: () => ({}) });
  assert.match(message(other.result), /기록에 아직 답이 보이지 않아요/);
});

test('Claude leaving its terminal mid-way stops the keys', async () => {
  const { result, form } = await answer(
    FOUR,
    [{ options: [1] }, { options: [0] }, { options: [0] }, { options: [0] }],
    () => {},
    { loseAfter: 2 },
  );
  assert.match(message(result), /터미널 앞에 있지 않아요/);
  assert.ok(form.keys.length <= 2);
});

test('Choices the keys cannot express are refused before any key', async () => {
  const many = {
    questions: [
      {
        ...OWNER,
        options: Array.from({ length: 9 }, (_, i) => ({ label: `선택 ${i + 1}` })),
      },
    ],
  };
  const r = await answer(many, [{ options: [0] }]);
  // Never identified (or refused as ambiguous): nothing pressed either way.
  assert.match(message(r.result), /구분되지 않는|확실하지 않아서 보내지 않았어요/);
  assert.deepEqual(r.form.keys, []);
  // A question that starts another is told apart: the whole question is compared, never a start.
  const prefix = {
    questions: [
      { ...OWNER, question: '누가 먼저 대응할까요?' },
      { ...OWNER, header: '두 번째', question: '누가 먼저 대응할까요? 주말에는요?' },
    ],
  };
  const p = await answer(prefix, [{ options: [0] }, { options: [1] }]);
  assert.match(message(p.result), /에서 답했어요/);
  assert.deepEqual(p.form.keys, ['1', '2', '1']);
  // The same text twice (or the same header twice) cannot be told apart: nothing pressed.
  const twice = {
    questions: [OWNER, { ...OWNER, header: '두 번째' }],
  };
  const t2 = await answer(twice, [{ options: [0] }, { options: [0] }]);
  assert.match(message(t2.result), /구분되지 않는|확실하지 않아서 보내지 않았어요/);
  assert.deepEqual(t2.form.keys, []);
});

test('Digits are pressed in question forms only: plans and permission prompts keep their arrows', () => {
  const src = readFileSync(
    path.join(import.meta.dirname, '..', 'desktop', 'prompts', 'claude-code.ts'),
    'utf8',
  );
  // The plan/permission flow presses Up, Down and Enter only.
  const flow = src.slice(src.indexOf('class Flow'), src.indexOf('async function answerChoice'));
  assert.doesNotMatch(flow, /'[1-9]'/);
  const keys = readFileSync(
    path.join(import.meta.dirname, '..', 'desktop', 'prompts', 'claude-question.ts'),
    'utf8',
  );
  assert.doesNotMatch(keys, /'(?:Escape|Tab|BTab|C-[a-z])'/);
});

test('Not waiting, or an option that does not exist: nothing is pressed', async () => {
  const moved = await answer(ONE, [{ options: [1] }], () => {}, { status: () => 'busy' });
  assert.ok(moved.result instanceof Error);
  assert.deepEqual(moved.form.keys, []);
  const stale = await answer(ONE, [{ options: [5] }]);
  assert.match(message(stale.result), /한 번짜리 선택지가 아니에요/);
  assert.deepEqual(stale.form.keys, []);
});

test('After the last key: an unreadable screen or a lagging record is said honestly', async () => {
  // A lone question: screens not read are no sign it went (it may still bring a review).
  const lone = await answer(ONE, [{ options: [0] }], () => {}, {
    unreadable: (form) => form.closed,
  });
  assert.match(message(lone.result), /제대로 반영되지 않아/);
  // After the review's Submit (the last key): sent, but not seen to close.
  const blind = await answer(FOUR, ALL, () => {}, {
    unreadable: (form) => form.closed,
  });
  assert.deepEqual(blind.result, {
    status: 'answered',
    message:
      'tmux work:1.0에 보냈지만 그 뒤 화면을 읽지 못해 확인하지 못했어요. 터미널을 확인해 주세요.',
  });
  assert.ok(blind.form.closed);
  const lag = await answer(ONE, [{ options: [0] }], () => {}, { noResult: true });
  assert.deepEqual(lag.result, {
    status: 'answered',
    message: 'tmux work:1.0에 보냈지만 기록에 아직 답이 보이지 않아요. 터미널을 확인해 주세요.',
  });
});

// ── PR #531 review: whole text, never a start; every step read before its key ─────────────────

/** A captured screen with some of its lines changed (the rest exactly as measured). */
const variant = (name: string, edits: [string | RegExp, string][]) => {
  let text = plainScreen(name).text;
  for (const [was, now] of edits) {
    const next = text.replace(was, now);
    assert.notEqual(next, text, String(was));
    text = next;
  }
  return { text };
};
/** The lines of a capture from the first one matching `first` (its top cut off). */
const cutFrom = (name: string, first: RegExp) => {
  const lines = plainScreen(name).text.split('\n');
  return { text: lines.slice(lines.findIndex((l) => first.test(l))).join('\n') };
};

test('Questions: the whole text decides; a start is matched only where the pane cut the top', () => {
  const r = request(ONE);
  const open = asForm(parseDialog(plainScreen('q348-n1-q1-open-80')));
  assert.equal(open.cutTop, false);
  assert.equal(shownQuestion(open, r), 0);
  // Same first 10+ characters, other words ("restart?" vs "deploy to?"): not this call.
  for (const question of [
    '이번 변경을 운영 서비스에 반영할 때 어떤 방식으로 진행하는 것이 좋을까요?',
    DEPLOY.question.replace('골라 주세요.', '골라 줘요.'),
    `${DEPLOY.question} 오늘 안에요.`,
  ])
    assert.equal(
      shownQuestion(open, request({ questions: [{ ...ONE.questions[0], question }] })),
      -1,
      question,
    );
  // The top cut off (no rule above): the end that shows must be the question's end, exactly.
  const cut = asForm(parseDialog(cutFrom('q348-n1-q1-open-80', /^ {2}│ 사용자 영향이/)));
  assert.equal(cut.cutTop, true);
  assert.equal(shownQuestion(cut, r), 0);
  const other = request({
    questions: [{ ...ONE.questions[0], question: DEPLOY.question.replace('한 번에', '두 번에') }],
  });
  assert.equal(shownQuestion(cut, other), -1);
  assert.equal(formShows(cut, r), true);
});

test('A question ending "Do you want …?" under the Ask tab bar is a question form, not a permission', () => {
  const screen = variant('q348-n1-q1-open-80', [
    [
      / {2}│ 이번 변경을[^\n]*\n {2}│ 사용자[^\n]*\n {2}│ 반영하는[^\n]*\n/,
      '  Do you want to deploy now?\n',
    ],
  ]);
  const d = asForm(parseDialog(screen));
  assert.equal(d.kind, 'question');
  const r = request({
    questions: [{ ...ONE.questions[0], question: 'Do you want to deploy now?' }],
  });
  assert.equal(shownQuestion(d, r), 0);
  // The permission prompts measured are still permission prompts.
  assert.equal(parseDialog(styled('e2-open')).kind, 'permission');
});

test('The review: told by its Submit/Cancel rows, read whole, never from a cut top', () => {
  const r = request(FOUR_B);
  const review = asForm(parseDialog(plainScreen('q348-s6-review')));
  assert.equal(review.kind, 'review');
  assert.equal(reviewShows(review, r), true);
  // Its top cut off (rule and tab bar gone): not this request's review as far as anyone can see.
  const cut = asForm(parseDialog(cutFrom('q348-s6-review', /^ {2}배포 방식: /)));
  assert.equal(cut.kind, 'review');
  assert.equal(reviewShows(cut, r), false);
  // An option merely named like the review's row is a question's row.
  const named = asForm(
    parseDialog(
      variant('q348-n1-q1-open-80', [
        ['1. 단계적 배포 (Recommended)', '1. Submit answers later'],
        ['2. 한 번에 배포', '2. Cancel'],
      ]),
    ),
  );
  assert.equal(named.kind, 'question');
  assert.equal(named.review, false);
});

test('Chat about this is never offered; an option labelled so is an option', () => {
  // Claude Code's adapter offers no chat: 2.1.296's numbered row, 2.1.322's unnumbered one.
  assert.equal(claudeCodePrompts.chats, undefined);
  const named = asForm(
    parseDialog(variant('q348-n1-q1-open-80', [['2. 한 번에 배포', '2. Chat about this']])),
  );
  const asOption = request({
    questions: [
      {
        ...ONE.questions[0],
        options: [
          ONE.questions[0].options[0],
          { ...ONE.questions[0].options[1], label: 'Chat about this' },
        ],
      },
    ],
  });
  assert.equal(questionShown(named, asOption), 0);
});

test('After the last pick: a frame without the form is waited out; the review never seen stops', async () => {
  // A redraw caught midway right after the last pick: not taken as sent, the review still comes.
  const blink = await answer(FOUR, ALL, (f) => {
    let once = true;
    f.onKey = (x) => {
      if (x.current === -1 && once) {
        once = false;
        x.blank = 2;
      }
    };
  });
  assert.match(message(blink.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(blink.form), ['2', '1', 'Right', '1', '1', '1']);
  assert.ok(blink.form.closed);
  // Unreadable for a moment there: the same.
  let misses = 0;
  const unread = await answer(FOUR, ALL, () => {}, {
    unreadable: (f) => f.current === -1 && misses++ < 2,
  });
  assert.match(message(unread.result), /에서 답했어요/);
  // The review never shows (something else is drawn): stopped, unverified, nothing submitted.
  const never = await answer(FOUR, ALL, (f) => {
    f.onKey = (x) => {
      if (x.current === -1) x.replaced = ['⏺ …', '─'.repeat(140), '  ⎿  Running…'].join('\n');
    };
  });
  assert.match(message(never.result), /제대로 반영되지 않아/);
  assert.match(message(never.result), /이미 일부 키를 눌렀으니/);
  assert.equal(never.form.closed, false);
  assert.deepEqual(typedKeys(never.form), ['2', '1', 'Right', '1', '1']);
});

test('A pane too low for the review of all questions: nothing pressed', async () => {
  for (const host of ['tmux', 'builtin'] as const) {
    const low = await answer(FOUR, ALL, () => {}, { host, height: 18 });
    assert.match(message(low.result), /창이 너무 작아요/, host);
    assert.deepEqual(low.form.keys, [], host);
  }
  // One question has no review: the same height answers it.
  const one = await answer(ONE, [{ options: [1] }], () => {}, { height: 18 });
  assert.match(message(one.result), /에서 답했어요/);
});

test('The review must list each whole answer under its own question, multi-select as the exact set', async () => {
  const target = {
    header: '대상',
    multiSelect: false,
    question: '어디에 배포할까요?',
    options: [{ label: 'Deploy to staging' }, { label: 'Deploy to production' }],
  };
  // The same start, another answer ("Deploy to staging" chosen, "Deploy to production" shown).
  const swapped = await answer(
    { questions: [target, OWNER] },
    [{ options: [0] }, { options: [0] }],
    (f) => {
      f.onKey = (x) => {
        if (x.current === -1) x.picked[0] = 1;
      };
    },
  );
  assert.match(message(swapped.result), /제대로 반영되지 않아/);
  assert.equal(swapped.form.closed, false);
  assert.deepEqual(swapped.form.keys, ['1', '1']);
  // One more box ticked than chosen: not the chosen set.
  const extra = await answer(
    FOUR_B,
    [{ options: [0] }, { options: [1] }, { options: [1] }, { options: [0] }],
    (f) => {
      f.onKey = (x) => {
        if (x.current === -1) x.checked[3][1] = true;
      };
    },
  );
  assert.match(message(extra.result), /제대로 반영되지 않아/);
  assert.equal(extra.form.closed, false);
  // The chosen set in the review, in the form's own order: submitted.
  const set = await answer(FOUR_B, [
    { options: [0] },
    { options: [1] },
    { options: [1] },
    { options: [2, 0] },
  ]);
  assert.match(message(set.result), /에서 답했어요/);
  assert.equal(set.form.recorded?.[CHECKS.question], '단위 테스트, 보안 점검 (Recommended)');
});

test('Multi-select: a ticked text row is a tick outside the picks', async () => {
  const r = await answer(ONE_MULTI, [{ options: [0] }], (f) => {
    f.textTicked[0] = true;
  });
  assert.match(message(r.result), /이미 고르던 답이 있어요/);
  assert.deepEqual(r.form.keys, []);
});

test('Typed answers: sent as written, the row read back whole (wrapped too), never normalised', async () => {
  // Words that are only marks once markdown is set aside still go in.
  const hash = await answer(ONE, [{ other: '#' }]);
  assert.match(message(hash.result), /에서 답했어요/);
  assert.equal(hash.form.recorded?.[ONE.questions[0].question], '#');
  // Long words wrap under the row at 50 columns: read whole across the lines.
  const long =
    '카나리 없이 절반씩 두 번에 나눠서 배포하고, 각 단계마다 지표를 30분씩 지켜본 뒤 넘어가요. '
      .repeat(3)
      .trim();
  const wrapped = await answer(
    FOUR,
    [{ options: [1] }, { options: [0] }, { other: long }, { options: [0] }],
    (f) => {
      f.width = 50;
    },
  );
  assert.match(message(wrapped.result), /에서 답했어요/);
  assert.equal(wrapped.form.recorded?.[CHANNEL.question], long);
  // The row shows less than was typed: no Enter.
  const short = await answer(ONE, [{ other: '절반씩 나눠서' }], (f) => {
    f.dropLast = true;
  });
  assert.match(message(short.result), /제대로 반영되지 않아/);
  assert.deepEqual(typedKeys(short.form), ['3', 'type']);
  // Too long to read back whole on screen (over 300 characters): nothing pressed.
  const tooLong = await answer(ONE, [{ other: '가'.repeat(301) }]);
  assert.match(message(tooLong.result), /300자/);
  assert.deepEqual(tooLong.form.keys, []);
  // A line break is not rewritten into a space: refused before anything.
  const broken = await answer(ONE, [{ other: '첫 줄\n둘째 줄' }]);
  assert.match(message(broken.result), /한 줄로/);
  assert.deepEqual(broken.form.keys, []);
});

test('Right before each key the screen is read again: a dialog drawn meanwhile stops it', async () => {
  const permission = [
    '─'.repeat(140),
    ' Bash command',
    ' ls build',
    ' Do you want to proceed?',
    ' ❯ 1. Yes',
    '   2. No',
    '',
    ' Esc to cancel · Tab to amend',
  ].join('\n');
  const r = await answer(FOUR, ALL, (f) => {
    // After the first pick: the step is seen (read 1), the next question read (2), then a
    // permission prompt is drawn just before the next key (read 3).
    f.onRead = (x, reads) => {
      if (x.keys.length === 1 && reads === 3) x.replaced = permission;
    };
  });
  assert.match(message(r.result), /화면이 바뀌어 멈췄어요/);
  assert.deepEqual(r.form.keys, ['2']);
});

test('The rows must have the call’s shape, and the call must still be open, before every key', async () => {
  // Same question and header, a row more than the call has: nothing pressed.
  const rows = await answer(ONE, [{ options: [1] }], () => {}, { drawn: [DEPLOY] });
  assert.ok(rows.result instanceof Error);
  assert.deepEqual(rows.form.keys, []);
  // Boxes missing for a multi-select call: nothing pressed.
  const boxed = await answer(ONE_MULTI, [{ options: [1] }], () => {}, {
    drawn: [{ ...CHECKS, multiSelect: false }],
  });
  assert.ok(boxed.result instanceof Error);
  assert.deepEqual(boxed.form.keys, []);
  // The call answered elsewhere after the first key: no further key.
  const closed = await answer(FOUR, ALL, () => {}, { closeAfter: 1 });
  assert.match(message(closed.result), /기다리고 있지 않아요/);
  assert.deepEqual(closed.form.keys, ['2']);
});

test('After this app stopped midway, a retry says so instead of blaming the person', async () => {
  const first = await answer(
    FOUR,
    ALL,
    (f) => {
      const press = f.key.bind(f);
      f.key = (name) => {
        // The digit lands, but the screen never shows the step.
        press(name);
        f.blank = 99;
      };
    },
    { eventId: 'retry-1' },
  );
  assert.match(message(first.result), /이미 일부 키를 눌렀으니/);
  // The form as that left it (question 2 open): the retry is told what happened.
  const again = await answer(FOUR, ALL, (f) => f.key('2'), { eventId: 'retry-1' });
  assert.match(message(again.result), /앞서 이 앱이 이 요청에 키를 일부 누르다 멈췄어요/);
  assert.deepEqual(again.form.keys, ['2']);
  // Another request in the same state: still the plain wording.
  const fresh = await answer(FOUR, ALL, (f) => f.key('2'), { eventId: 'retry-2' });
  assert.match(message(fresh.result), /이미 고르던 답이 있어요/);
});

// ── PR #531 review, round 2 ──────────────────────────────────────────────────────────────────

test('Someone writing in the text row: no digit at all, before or between keys', async () => {
  // Words there, the marker elsewhere; the marker on it (editing), empty or not.
  for (const setup of [
    (f: Form348) => {
      f.typed[0] = '쓰던 글';
    },
    (f: Form348) => {
      f.cursor[0] = 2;
    },
    (f: Form348) => {
      f.cursor[0] = 2;
      f.typed[0] = '쓰던';
    },
  ]) {
    const r = await answer(ONE, [{ options: [1] }], setup);
    assert.match(message(r.result), /이미 고르던 답이 있어요/);
    assert.deepEqual(r.form.keys, []);
    assert.equal(r.form.closed, false);
  }
  // The person moves onto the text row of question 2 right before its digit: stopped there.
  const between = await answer(FOUR, ALL, (f) => {
    f.onRead = (x, reads) => {
      if (x.keys.length === 1 && reads === 3) x.cursor[1] = CHECKS.options.length;
    };
  });
  assert.match(message(between.result), /화면이 바뀌어 멈췄어요/);
  assert.deepEqual(between.form.keys, ['2']);
});

test('A lone multi-select question: Enter only while exactly the picks are ticked', async () => {
  const r = await answer(ONE_MULTI, [{ options: [1, 2] }], (f) => {
    f.onKey = (x) => {
      // The person unticks a box as the marker reaches Submit.
      if (x.keys.at(-1) === 'Right') x.checked[0][2] = false;
    };
  });
  assert.match(message(r.result), /제대로 반영되지 않아/);
  assert.deepEqual(typedKeys(r.form), ['2', '3', 'Right']);
  assert.equal(r.form.closed, false);
});

test('A lone single-select question: a review that comes is checked and submitted, a blank frame is no answer', async () => {
  const r = await answer(ONE, [{ options: [1] }], (f) => {
    f.loneReview = true;
    f.onKey = (x) => {
      if (x.keys.length === 1) x.blank = 2;
    };
  });
  assert.match(message(r.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(r.form), ['2', '1']);
  assert.ok(r.form.closed);
  // The review lists another answer: not submitted.
  const other = await answer(ONE, [{ options: [1] }], (f) => {
    f.loneReview = true;
    f.onKey = (x) => {
      if (x.current === -1) x.picked[0] = 0;
    };
  });
  assert.match(message(other.result), /제대로 반영되지 않아/);
  assert.equal(other.form.closed, false);
});

test('Questions with previews: declined before any choice, and never a key', async () => {
  const withPreview = (q: Question): Question => ({
    ...q,
    options: q.options.map((o, i) => (i ? o : { ...o, preview: '┌ 화면 ┐\n└──────┘' })),
  });
  // Any question of the call, single- or multi-select.
  for (const input of [
    { questions: [withPreview(ONE.questions[0])] },
    { questions: [DEPLOY, withPreview(CHECKS), CHANNEL, OWNER] },
  ]) {
    assert.equal(claudeCodePrompts.declines?.(request(input)), 'preview');
    const r = await answer(input, ALL.slice(0, input.questions.length) as never, () => {}, {
      drawn: input.questions.map((q) => ({
        ...q,
        options: q.options.map((o) => ({ label: o.label, description: o.description })),
      })),
    });
    assert.match(message(r.result), /미리보기가 있어 터미널에서 직접 답해 주세요/);
    assert.deepEqual(r.form.keys, []);
  }
  assert.equal(claudeCodePrompts.declines?.(request(FOUR)), null);
});

test('The review is split where its entries start their lines, never where a header’s words recur', async () => {
  const deploy = {
    header: 'Deploy',
    multiSelect: false,
    question: 'How should we deploy?',
    options: [{ label: 'Canary' }, { label: 'All at once' }],
  };
  const owner = {
    header: 'Owner',
    multiSelect: false,
    question: 'Who answers pages?',
    options: [{ label: 'On-call' }, { label: 'Author' }],
  };
  const r = await answer({ questions: [deploy, owner] }, [
    { other: 'Ask Owner: first' },
    { options: [1] },
  ]);
  assert.match(message(r.result), /에서 답했어요/);
  assert.deepEqual(r.form.recorded, {
    [deploy.question]: 'Ask Owner: first',
    [owner.question]: 'Author',
  });
});

test('The record is compared with the call’s own words, not the request as shown', async () => {
  const build = {
    header: 'Build',
    multiSelect: false,
    question: 'Where  to build?',
    options: [{ label: 'Build  locally' }, { label: 'CI' }],
  };
  const input = { questions: [build] };
  const r = request(input);
  // The request as shown folds the spaces; the record keeps them.
  assert.equal(r.questions[0].options[0].label, 'Build locally');
  const record = { answers: { 'Where  to build?': 'Build  locally' } };
  assert.equal(recordedAnswers(r, [{ options: [0] }], record, input), true);
  assert.equal(recordedAnswers(r, [{ options: [1] }], record, input), false);
  // Without the call's words the folded request does not match the record.
  assert.equal(recordedAnswers(r, [{ options: [0] }], record), false);
  // An input of another shape says nothing.
  assert.equal(recordedAnswers(r, [{ options: [0] }], record, { questions: [] }), null);
  // End to end: identified on screen, sent, and the record holds the label as written.
  const sent = await answer(input, [{ options: [0] }]);
  assert.match(message(sent.result), /에서 답했어요/);
});

// ── PR #531 review, round 3: one guard before every key ──────────────────────────────────────

test('An old screen with the options in another order: no key, not even with the same rows', async () => {
  const swapped = { ...ONE.questions[0], options: [...ONE.questions[0].options].reverse() };
  const stale = await answer(ONE, [{ options: [1] }], () => {}, { drawn: [swapped] });
  assert.ok(stale.result instanceof Error || /멈췄어요|반영되지/.test(message(stale.result)));
  assert.deepEqual(stale.form.keys, []);
  // Question 2 drawn in another order after question 1: stopped there.
  const later = await answer(FOUR, ALL, () => {}, {
    drawn: [DEPLOY, { ...CHECKS, options: [...CHECKS.options].reverse() }, CHANNEL, OWNER],
  });
  assert.deepEqual(later.form.keys, ['2']);
  assert.equal(later.form.closed, false);
});

test('A label is shown exactly: whole, wrapped on, or cut where what is left fits it alone', () => {
  const row = (text: string, below: string[] = []) => ({ number: 1, cursor: false, text, below });
  const deploy = ['단계적 배포 (Recommended)', '한 번에 배포'];
  assert.ok(labelShown(row('한 번에 배포'), deploy, 1));
  assert.ok(labelShown(row('한 번에', ['배포', '모든 서버에 동시에']), deploy, 1));
  assert.ok(labelShown(row('단계적 배…'), deploy, 0));
  assert.ok(!labelShown(row('단계적 배포'), deploy, 1));
  assert.ok(!labelShown(row('단계적 배포 (Recommended)'), ['단계적 배포', '한 번에 배포'], 0));
  assert.ok(!labelShown(row('한 번…'), deploy, 0));
  // What is left of a cut label fits another option too: not told apart.
  const targets = ['Deploy to staging', 'Deploy to prod'];
  assert.ok(!labelShown(row('Deploy to…'), targets, 0));
  assert.ok(!labelShown(row('Deploy to…'), targets, 1));
  assert.ok(labelShown(row('Deploy to s…'), targets, 0));
});

test('Identifying the call: the option rows too, so the same question with other options is another call', () => {
  const d = parseDialog(plainScreen('q348-n1-q1-open-80')) as Dialog;
  const reversed = {
    questions: [{ ...ONE.questions[0], options: [...ONE.questions[0].options].reverse() }],
  };
  const fewer = {
    questions: [{ ...ONE.questions[0], options: ONE.questions[0].options.slice(0, 1) }],
  };
  const call = (id: string, input: object) => ({
    id,
    tool: 'AskUserQuestion',
    input: input as Record<string, unknown>,
  });
  const one = claudeCodePrompts.identify(d, [
    call('a', reversed),
    call('b', ONE),
    call('c', fewer),
  ]);
  assert.equal(one.status, 'one');
  assert.equal(one.status === 'one' && one.asked.call.id, 'b');
  // Only calls whose options differ: none (the card is held back from the start).
  assert.equal(
    claudeCodePrompts.identify(d, [call('a', reversed), call('c', fewer)]).status,
    'none',
  );
});

test('The text row: placeholder right before the paste, idle before every other key', async () => {
  // Words appear on the text row right after its digit (someone typing): nothing pasted.
  for (const edit of [
    (x: Form348) => {
      x.typed[0] = 'm';
    },
  ]) {
    const r = await answer(ONE, [{ other: '직접 쓴 답' }], (f) => {
      f.onKey = (x) => {
        if (x.keys.length === 1) edit(x);
      };
    });
    assert.deepEqual(typedKeys(r.form), ['3']);
    assert.equal(r.form.closed, false);
    assert.equal(r.form.typed[0], 'm');
  }
});

test('Boxes are decided on the screen read right then: one ticked meanwhile is never pressed', async () => {
  // The person ticks a box we are about to tick, at every read before our digit for it: that
  // digit is never pressed (it would untick the box); we stop or carry on, never toggle it off.
  for (const [box, after] of [
    [1, 0],
    [2, 1],
  ] as const) {
    let hit = 0;
    for (let at = 1; at <= 12; at++) {
      let ticked = false;
      const r = await answer(ONE_MULTI, [{ options: [1, 2] }], (f) => {
        f.onRead = (x, reads) => {
          if (x.keys.length === after && reads === at) {
            x.checked[0][box] = true;
            ticked = true;
          }
        };
      });
      if (!ticked) continue;
      hit++;
      const ours = typedKeys(r.form).slice(after);
      assert.ok(!ours.includes(String(box + 1)), `box ${box + 1}, read ${at}: ${ours}`);
      assert.equal(r.form.checked[0][box], true);
    }
    assert.ok(hit >= 2, `box ${box + 1}: ${hit} reads`);
  }
});

// ── PR #531 review, round 4 ──────────────────────────────────────────────────────────────────

test('A lone multi-select question whose Submit brings the review (2.1.296): checked, then submitted', async () => {
  // As captured: the review after Enter on Submit lists the ticked options under the question.
  const fruit = request({
    questions: [
      {
        question: 'Pick fruits',
        header: 'Fruit',
        multiSelect: true,
        options: [{ label: 'Apple' }, { label: 'Banana' }, { label: 'Cherry' }],
      },
    ],
  });
  const b6 = asForm(parseDialog(styled('b6-after-submit-enter')));
  assert.equal(b6.review, true);
  assert.deepEqual(reviewEntries(b6, fruit), { layout: 'list', entries: ['Apple, Cherry'] });
  // End to end: ticks, →, Enter on Submit, then the review's 1.
  const r = await answer(ONE_MULTI, [{ options: [1, 2] }], (f) => {
    f.loneReview = true;
  });
  assert.match(message(r.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(r.form), ['2', '3', 'Right', 'Enter', '1']);
  assert.ok(r.form.closed);
  // The review shows another set (changed meanwhile): not submitted.
  const other = await answer(ONE_MULTI, [{ options: [1, 2] }], (f) => {
    f.loneReview = true;
    f.onKey = (x) => {
      if (x.keys.at(-1) === 'Enter') x.checked[0][0] = true;
    };
  });
  assert.match(message(other.result), /제대로 반영되지 않아/);
  assert.equal(other.form.closed, false);
});

// ── PR #531 review, round 5: spaces and characters kept; only line breaks and gutters are layout ──

test('Typed words read back with their spaces and characters: only where the line breaks may differ', async () => {
  assert.ok(showsExactly(screenText(['a b']), 'a b'));
  assert.ok(showsExactly(screenText(['a', '   b']), 'a b'));
  assert.ok(showsExactly(screenText(['ab', '   cd']), 'abcd'));
  assert.ok(!showsExactly(screenText(['ab']), 'a b'));
  assert.ok(!showsExactly(screenText(['a b']), 'ab'));
  assert.ok(!showsExactly(screenText(['a│b']), 'ab'));
  assert.ok(!showsExactly(screenText(['a  b']), 'a b'));
  // End to end: the row shows the words with a space lost, or a bar in it: no Enter.
  for (const [words, shown] of [
    ['a b', 'ab'],
    ['ab', 'a│b'],
  ]) {
    const r = await answer(ONE, [{ other: words }], (f) => {
      f.onKey = (x) => {
        if (x.keys.at(-1)?.startsWith('type:')) x.typed[0] = shown;
      };
    });
    assert.match(message(r.result), /제대로 반영되지 않아/, words);
    assert.ok(!typedKeys(r.form).includes('Enter'), words);
    assert.equal(r.form.closed, false);
  }
});

test('The review shows each answer one way only: `Yes` is not `"Yes"`', async () => {
  const confirm: Question = {
    header: '확인',
    multiSelect: false,
    question: '이대로 진행할까요?',
    options: [{ label: 'Yes' }, { label: '"Yes"' }],
  };
  const input = { questions: [confirm, CHANNEL] };
  const ok = await answer(input, [{ options: [1] }, { options: [0] }]);
  assert.match(message(ok.result), /에서 답했어요/);
  // Picked `Yes`, the review lists `"Yes"` (changed meanwhile): not submitted.
  const other = await answer(input, [{ options: [0] }, { options: [0] }], (f) => {
    f.onKey = (x) => {
      if (x.current === -1) x.picked[0] = 1;
    };
  });
  assert.match(message(other.result), /제대로 반영되지 않아/);
  assert.equal(other.form.closed, false);
});

test('Labels told apart by their spaces too: `Build ID` is not `BuildID`, unless a line break hides it', async () => {
  const row = (text: string, below: string[] = []) => ({ number: 1, cursor: false, text, below });
  const ids = ['Build ID', 'BuildID'];
  assert.ok(labelShown(row('Build ID'), ids, 0));
  assert.ok(!labelShown(row('Build ID'), ids, 1));
  assert.ok(labelShown(row('BuildID'), ids, 1));
  assert.ok(!labelShown(row('BuildID'), ids, 0));
  // Broken at the space: either label could be drawn so; no key.
  assert.ok(!labelShown(row('Build', ['ID']), ids, 0));
  assert.ok(!labelShown(row('Build', ['ID']), ids, 1));
  // End to end, both labels on one line each: answered by the right digit.
  const input = {
    questions: [
      {
        header: '빌드',
        multiSelect: false,
        question: '어느 값을 쓸까요?',
        options: [{ label: 'Build ID' }, { label: 'BuildID' }],
      },
    ],
  };
  const r = await answer(input, [{ options: [1] }]);
  assert.match(message(r.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(r.form), ['2']);
});

// ── Signals: the built-in terminal's own hooks (#513) ─────────────────────────────────────────

test('Hooks: the open dialog is waiting even while the record says busy; tmux without them is not', async () => {
  const busy = () => 'busy';
  const told = await answer(ONE, [{ options: [1] }], () => {}, {
    host: 'builtin',
    hooks: askHooks,
    status: busy,
  });
  assert.equal(told.view.status, 'ready');
  assert.deepEqual(typedKeys(told.form), ['2']);
  assert.match(message(told.result), /답했어요/);
  const plain = await answer(ONE, [{ options: [1] }], () => {}, { host: 'tmux', status: busy });
  assert.equal(plain.view.status === 'unavailable' && plain.view.reason, 'not-waiting');
  assert.deepEqual(plain.form.keys, []);
});

test('#537: a busy session whose hooks and screen agree on four questions gets its card, and the answer goes in', async () => {
  // The record says busy (a teammate runs); the hooks drew the question form and the screen shows it.
  const busy = () => 'busy';
  const records = [
    promptRecord('please'),
    usesRecord([{ id: 'toolu_q', name: 'AskUserQuestion', input: FOUR }]),
  ];
  const answers = [
    { options: [1] },
    { options: [0, 2] },
    { other: '운영 채널과 담당자 둘 다' },
    { options: [0] },
  ];
  const form = new Form348(FOUR.questions);
  const h = await harness(form, FOUR, { host: 'builtin', hooks: askHooks, status: busy });
  try {
    const signals = askHooks(form)
      .map((l) => `${l}\n`)
      .join('');
    const o = await throughOffice(h.target, records, signals);
    // A question is a request in the transcript already; the hooks confirm it is drawn now.
    assert.equal(o.asked.before?.callId, 'toolu_q');
    assert.deepEqual(
      o.list.map((c) => [c.sessionId, c.callId, c.tool]),
      [[o.before.id, 'toolu_q', 'AskUserQuestion']],
    );
    assert.equal(o.after.observedStatus, 'call');
    assert.equal(o.state.after, 'attention', 'the card is drawn');
    const asked = o.asked.after!;
    assert.equal(asked.callId, 'toolu_q');
    assert.equal(asked.request.kind === 'question' && asked.request.questions.length, 4);
    // What office:prompt and office:answer do with it: ready, and the call's own keys.
    const view = await inspectPrompt(claudeCodePrompts, asked, h.target, 'on');
    assert.equal(view.status, 'ready');
    const result = await answerRequest(claudeCodePrompts, asked, h.target, {
      eventId: asked.id,
      kind: 'question',
      callId: 'toolu_q',
      answers,
    });
    assert.match(message(result), /에서 답했어요/);
    assert.deepEqual(typedKeys(form), ['2', '1', '3', 'Right', '3', 'type', 'Enter', '1', '1']);
    assert.deepEqual(form.recorded, {
      [DEPLOY.question]: '한 번에 배포',
      [CHECKS.question]: '단위 테스트, 보안 점검 (Recommended)',
      [CHANNEL.question]: '운영 채널과 담당자 둘 다',
      [OWNER.question]: '백엔드 당번 (Recommended)',
    });
    // Answered: the hooks' PostToolUse closes it, nothing is reported open any more.
    const again = await throughOffice(
      h.target,
      records,
      askHooks(form)
        .map((l) => `${l}\n`)
        .join(''),
    );
    assert.deepEqual(again.list, []);
  } finally {
    await h.done();
  }
  // Without hooks (tmux): nothing is told, the session is as the transcript and record say.
  const plain = new Form348(FOUR.questions);
  const t = await harness(plain, FOUR, { host: 'tmux', status: busy });
  try {
    const o = await throughOffice(t.target, records, null);
    assert.deepEqual(o.list, []);
    assert.equal(o.after, o.before);
    const view = await inspectPrompt(claudeCodePrompts, o.asked.after!, t.target, 'on');
    assert.equal(view.status === 'unavailable' && view.reason, 'not-waiting');
    assert.deepEqual(plain.keys, []);
  } finally {
    await t.done();
  }
});

test('#537: the confirmed question is the request, not the live record’s guess of the latest call', async () => {
  // A question and a command in one reply; the record waits (for permission: its guess is the
  // command, the latest call still open). The hooks and the screen say the question is open.
  const bash = { id: 'toolu_bash', name: 'Bash', input: { command: 'ls' } };
  const form = new Form348(ONE.questions);
  const h = await harness(form, ONE, { host: 'builtin', hooks: askHooks, also: [bash] });
  try {
    const records = [
      promptRecord('please'),
      usesRecord([{ id: 'toolu_q', name: 'AskUserQuestion', input: ONE }, bash]),
    ];
    const signals = askHooks(form)
      .map((l) => `${l}\n`)
      .join('');
    const o = await throughOffice(h.target, records, signals, 'permission prompt');
    // The guess alone: the command's card, which the question on screen never matches.
    assert.equal(o.asked.guess?.callId, 'toolu_bash');
    const wrong = await inspectPrompt(claudeCodePrompts, o.asked.guess!, h.target, 'on');
    assert.equal(wrong.status === 'unavailable' && wrong.reason, 'mismatch');
    // Confirmed: the question's card, and the answer passes answers' own same-call check.
    const asked = o.asked.after!;
    assert.equal(asked.callId, 'toolu_q');
    assert.equal(asked.request.kind, 'question');
    assert.equal(o.state.after, 'attention');
    const view = await inspectPrompt(claudeCodePrompts, asked, h.target, 'on');
    assert.equal(view.status === 'ready' && view.callId, 'toolu_q');
    const result = await answerRequest(claudeCodePrompts, asked, h.target, {
      eventId: asked.id,
      kind: 'question',
      callId: 'toolu_q',
      answers: [{ options: [1] }],
    });
    assert.match(message(result), /에서 답했어요/);
    assert.deepEqual(typedKeys(form), ['2']);
  } finally {
    await h.done();
  }
});

test('Hooks that tell nothing for sure leave it to the screen and the transcript, as without them', async () => {
  // Nothing open; or a call the transcript has not written: the call the screen shows is answered.
  for (const hooks of [
    () => [hookLine('PreToolUse', 'Read', 'r1'), hookLine('PostToolUse', 'Read', 'r1')],
    () => [
      hookLine('PreToolUse', 'AskUserQuestion', 'toolu_new'),
      hookLine('PermissionRequest', 'AskUserQuestion'),
    ],
  ]) {
    const r = await answer(ONE, [{ options: [1] }], () => {}, { host: 'builtin', hooks });
    assert.equal(r.view.status, 'ready');
    assert.deepEqual(typedKeys(r.form), ['2']);
    assert.match(message(r.result), /답했어요/);
  }
});

test('Hooks: lines a call’s own keys could spoil never hide the open dialog', async () => {
  const busy = () => 'busy';
  const questions = ONE.questions;
  // (A) An MCP tool that takes a session_id, and (B) the question's own input holding an
  // agent_id: written by the real hook, which keeps the event's own pairs only.
  const real = await hookFile([
    { session_id: SID, hook_event_name: 'UserPromptSubmit', prompt: 'x' },
    {
      session_id: SID,
      hook_event_name: 'PreToolUse',
      tool_name: 'mcp__vault__login',
      tool_input: { session_id: 'sk-SECRET' },
      tool_use_id: 'toolu_mcp',
    },
    {
      session_id: SID,
      hook_event_name: 'PostToolUse',
      tool_name: 'mcp__vault__login',
      tool_input: { session_id: 'sk-SECRET' },
      tool_response: { session_id: 'sk-SECRET' },
      tool_use_id: 'toolu_mcp',
    },
    {
      session_id: SID,
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_input: { questions, metadata: { agent_id: 'main-agent-input' } },
      tool_use_id: 'toolu_q',
    },
    {
      session_id: SID,
      hook_event_name: 'PermissionRequest',
      tool_name: 'AskUserQuestion',
      tool_input: { questions, metadata: { agent_id: 'main-agent-input' } },
    },
  ]);
  assert.doesNotMatch(real, /sk-SECRET|main-agent-input/);
  const open = [
    hookLine('PreToolUse', 'AskUserQuestion', 'toolu_q'),
    hookLine('PermissionRequest', 'AskUserQuestion'),
  ];
  const cases: [string, Options['hooks']][] = [
    ['A/B real hook', () => real],
    // (C) a subagent's line with a key twice, while the question is open.
    [
      'C subagent',
      () => [
        ...open,
        `v2 "agent_id":"a1" "session_id":"${SID}" "hook_event_name":"UserPromptSubmit" "session_id":"${SID}"`,
      ],
    ],
    // A line of the conversation with a key twice: not read, nothing closed.
    ['twice', () => [...open, `${hookLine('UserPromptSubmit')} "session_id":"${SID}"`]],
    // The answer's line half written (no newline yet): not taken for answered.
    [
      'half',
      () =>
        open.map((l) => `${l}\n`).join('') + hookLine('PostToolUse', 'AskUserQuestion', 'toolu_q'),
    ],
  ];
  for (const [name, hooks] of cases) {
    // Busy (a teammate running): only the hooks' open dialog lets it answer.
    const r = await answer(ONE, [{ options: [1] }], () => {}, {
      host: 'builtin',
      hooks,
      status: busy,
    });
    assert.equal(r.view.status, 'ready', name);
    assert.deepEqual(typedKeys(r.form), ['2'], name);
    assert.match(message(r.result), /답했어요/, name);
  }
});

test('Hooks: PostToolUse tells the answer went in; what it was waits for the transcript', async () => {
  // The record written a moment later: read again until it says, then compared exactly.
  const late = await answer(ONE, [{ options: [0] }], () => {}, {
    host: 'builtin',
    hooks: askHooks,
    lateResult: 4,
  });
  assert.match(message(late.result), /에서 답했어요/);
  assert.deepEqual(typedKeys(late.form), ['1']);
  // Never written: the hook alone does not say what was recorded.
  const told = await answer(ONE, [{ options: [0] }], () => {}, {
    host: 'builtin',
    hooks: askHooks,
    noResult: true,
  });
  assert.match(message(told.result), /기록에 아직 답이 보이지 않아요/);
  assert.deepEqual(typedKeys(told.form), ['1']);
  const plain = await answer(ONE, [{ options: [0] }], () => {}, {
    host: 'builtin',
    noResult: true,
  });
  assert.match(message(plain.result), /기록에 아직 답이 보이지 않아요/);
});

test('A call the hooks saw answered gets no keys, before the transcript has its result', async () => {
  // PostToolUse came; the transcript has not written the result yet. Without that line the same
  // form is answered: the hooks' `done` alone refuses it.
  const open = [
    hookLine('PreToolUse', 'AskUserQuestion', 'toolu_q'),
    hookLine('PermissionRequest', 'AskUserQuestion'),
  ];
  const told = await answer(ONE, [{ options: [0] }], () => {}, {
    host: 'builtin',
    hooks: () => [...open, hookLine('PostToolUse', 'AskUserQuestion', 'toolu_q')],
  });
  assert.match(message(told.result), /이미 답이 들어갔어요/);
  assert.deepEqual(told.form.keys, []);
  const control = await answer(ONE, [{ options: [0] }], () => {}, {
    host: 'builtin',
    hooks: () => open,
  });
  assert.match(message(control.result), /답했어요/);
  assert.deepEqual(typedKeys(control.form), ['1']);
});

test('Hooks: a dialog the screen no longer shows is not waiting (an allowed command still running)', async () => {
  // PermissionRequest came, no PostToolUse yet (the command runs), the record says busy and
  // the screen shows the prompt: not waiting, as without hooks.
  const r = await answer(ONE, [{ options: [0] }], (f) => (f.recorded = {}), {
    host: 'builtin',
    status: () => 'busy',
    noResult: true,
    hooks: () => [
      hookLine('PreToolUse', 'AskUserQuestion', 'toolu_q'),
      hookLine('PermissionRequest', 'AskUserQuestion'),
    ],
  });
  assert.equal(r.view.status === 'unavailable' && r.view.reason, 'not-waiting');
  assert.deepEqual(r.form.keys, []);
});

test('Hooks that said nothing at first are read again: an answer told later stops the keys', async () => {
  const open = [
    hookLine('PreToolUse', 'AskUserQuestion', 'toolu_q'),
    hookLine('PermissionRequest', 'AskUserQuestion'),
  ];
  // First look: an empty file, or the first line half written. Then (answered in the terminal
  // meanwhile, the transcript not written yet) the hooks tell PostToolUse.
  for (const first of ['', hookLine('PreToolUse', 'AskUserQuestion', 'toolu_q')]) {
    let reads = 0;
    const form = new Form348(ONE.questions);
    const h = await harness(form, ONE, {
      host: 'builtin',
      hooks: () =>
        reads++ === 0 ? first : [...open, hookLine('PostToolUse', 'AskUserQuestion', 'toolu_q')],
    });
    try {
      const event = asking(request(ONE));
      const r = await answerRequest(claudeCodePrompts, event, h.target, {
        eventId: event.id,
        kind: 'question',
        callId: 'toolu_q',
        answers: [{ options: [0] }],
      }).catch((e: Error) => e);
      assert.ok(reads >= 2, `read again (${reads})`);
      assert.match(message(r), /이미 답이 들어갔어요/, JSON.stringify(first));
      assert.deepEqual(form.keys, []);
    } finally {
      await h.done();
    }
  }
});

test('office:prompt on a host without hooks, or hooks with nothing open, parses no more transcript', async () => {
  const cases: [string, Options, number, number][] = [
    // [name, options, reads making the target, reads of one look]
    ['tmux', { host: 'tmux' }, 0, 1],
    ['orca', { host: 'orca' }, 0, 1],
    ['builtin, no hooks', { host: 'builtin' }, 0, 1],
    [
      'builtin, nothing open',
      {
        host: 'builtin',
        hooks: () => [hookLine('PreToolUse', 'Read', 'r1'), hookLine('PostToolUse', 'Read', 'r1')],
      },
      0,
      1,
    ],
    // A dialog open: its call checked against the transcript — once per look, shared.
    ['builtin, open', { host: 'builtin', hooks: askHooks }, 1, 1],
  ];
  for (const [name, options, making, looking] of cases) {
    let reads = 0;
    const form = new Form348(ONE.questions);
    const h = await harness(form, ONE, { ...options, onTail: () => (reads += 1) });
    try {
      assert.equal(reads, making, `${name}: making the target`);
      const before = reads;
      const view = await inspectPrompt(claudeCodePrompts, asking(request(ONE)), h.target, 'on');
      assert.equal(view.status, 'ready', name);
      assert.equal(reads - before, looking, `${name}: one look`);
    } finally {
      await h.done();
    }
  }
});

test('A result without the answers is read once, not waited on (tmux, Orca, built-in)', async () => {
  for (const host of ['tmux', 'orca', 'builtin'] as const) {
    let reads = 0;
    const r = await answer(ONE, [{ options: [0] }], () => {}, {
      host,
      ...(host === 'builtin' && { hooks: askHooks }),
      record: () => ({ rejected: true }),
      onResult: () => (reads += 1),
    });
    assert.match(message(r.result), /기록에 아직 답이 보이지 않아요/, host);
    assert.ok(reads <= 3, `${host}: ${reads} reads`);
  }
});
