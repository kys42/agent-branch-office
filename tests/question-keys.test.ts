import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseStyledScreen } from '../desktop/composer/index.js';
import {
  claudeCodePrompts,
  claudeTarget,
  signalledTarget,
  parseDialog,
  recordIn,
  recordedAnswers,
  reviewShows,
  shownQuestion,
  type ClaudeTargetDeps,
  type Dialog,
  type QuestionForm,
} from '../desktop/prompts/index.js';
import { answerRequest, inspectPrompt } from '../desktop/answers.js';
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
    { other: '운영 채널과  담당자 둘 다' },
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
  assert.equal(recordIn(text, 'missing'), null);
});

// ── A simulated Claude Code 2.1.348 form (measured drawing and keys) ─────────────────────────

/** Terminal columns: Hangul, CJK and full-width forms take two. */
const cols = (text: string) =>
  [...text].reduce((n, c) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/.test(c) ? 2 : 1), 0);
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
  private q = 0;
  private review = false;
  private cursor: number[];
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
    else if (this.lone()) this.close();
    else this.review = true;
  }
  /** One key as a terminal sends it (tmux key names; bytes are mapped by the harness). */
  key(name: string) {
    this.keys.push(name);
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
      if (this.submitFocus) return this.close();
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
    const text = this.typed[this.q] || 'Type something else';
    rows.push(
      `  ${textRow ? '❯' : ' '} ${n}. ${q.multiSelect ? '[ ] ' : ''}${text}`,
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
  /**
   * The session's hooks (#513): the lines its signal file holds, as Claude Code 2.1.348 writes
   * them while the form is open and once it closed. Absent: a host without signals.
   */
  hooks?: (form: Form348) => string[];
}

/** A signal line as the hook command writes it (measured order of the pairs). */
const hookLine = (event: string, tool?: string, id?: string, session = SID) =>
  `v1 "session_id":"${session}" "hook_event_name":"${event}"` +
  (tool ? ` "tool_name":"${tool}"` : '') +
  (id ? ` "tool_use_id":"${id}"` : '') +
  ' ';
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
  const recorded = () =>
    options.record
      ? options.record(form)
      : { questions: input.questions, answers: form.recorded, annotations: {} };
  const deps: ClaudeTargetDeps = {
    sessionsDir: dir,
    codexHome: '/nonexistent',
    alive: () => true,
    bin: (name) => `/bin/${name}`,
    wait: async () => {
      await writeFile(path.join(dir, '4242.json'), record());
    },
    readTail: async () =>
      jsonl([
        promptRecord('please'),
        usesRecord([{ id: 'toolu_q', name: 'AskUserQuestion', input }]),
        ...(form.closed && !options.noResult ? [resultRecord('toolu_q', recorded())] : []),
      ]),
    builtin: {
      sessions: async () => null,
      screen: async () => {
        const lines = screen().split('\n');
        return {
          lines,
          faint: lines.map(() => []),
          cols: form.width,
          rows: 50,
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
        signals: async () => options.hooks!(form).join('\n') + '\n',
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
        if (args.some((a) => a.startsWith('#{pane_in_mode}'))) return '0 50\n';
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

const asking = (r: InputRequest): AskingEvent => ({
  id: 'toolu_q:tool0',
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
  options: Options = {},
) {
  const form = new Form348(input.questions);
  setup(form);
  const h = await harness(form, input, options);
  try {
    const r = request(input);
    const event = asking(r);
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

test('Multi-select rows already ticked: only the rows that differ are pressed', async () => {
  const { result, form } = await answer(ONE_MULTI, [{ options: [0] }], (f) => {
    f.checked[0][0] = true;
    f.checked[0][2] = true;
  });
  assert.match(message(result), /에서 답했어요/);
  assert.deepEqual(typedKeys(form), ['3', 'Right', 'Enter']);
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
  // The digit moved the marker only; nothing was typed onto the old words.
  assert.deepEqual(typedKeys(words.form), ['3']);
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
  // No answers in the record: the result is there, the answer is reported.
  const other = await answer(ONE, [{ options: [1] }], () => {}, { record: () => ({}) });
  assert.match(message(other.result), /에서 답했어요/);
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
  // A question that starts another cannot be told apart on screen.
  const prefix = {
    questions: [
      { ...OWNER, question: '누가 먼저 대응할까요?' },
      { ...OWNER, header: '두 번째', question: '누가 먼저 대응할까요? 주말에는요?' },
    ],
  };
  const p = await answer(prefix, [{ options: [0] }, { options: [0] }]);
  assert.match(message(p.result), /구분되지 않는|확실하지 않아서 보내지 않았어요/);
  assert.deepEqual(p.form.keys, []);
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
  const blind = await answer(ONE, [{ options: [0] }], () => {}, {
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

test('Hooks: nothing open, or another call open, offers nothing and sends nothing', async () => {
  const none = await answer(ONE, [{ options: [1] }], () => {}, {
    host: 'builtin',
    hooks: () => [hookLine('PreToolUse', 'Read', 'r1'), hookLine('PostToolUse', 'Read', 'r1')],
  });
  assert.notEqual(none.view.status, 'ready');
  assert.ok(none.result instanceof Error);
  assert.deepEqual(none.form.keys, []);
  // The hooks name a call the transcript has not written yet: never taken for the one it has.
  const other = await answer(ONE, [{ options: [1] }], () => {}, {
    host: 'builtin',
    hooks: () => [
      hookLine('PreToolUse', 'AskUserQuestion', 'toolu_new'),
      hookLine('PermissionRequest', 'AskUserQuestion'),
    ],
  });
  assert.notEqual(other.view.status, 'ready');
  assert.deepEqual(other.form.keys, []);
});

test('Hooks: the answer is known from PostToolUse even before the transcript writes it', async () => {
  const told = await answer(ONE, [{ options: [0] }], () => {}, {
    host: 'builtin',
    hooks: askHooks,
    noResult: true,
  });
  assert.match(message(told.result), /에서 답했어요/);
  const plain = await answer(ONE, [{ options: [0] }], () => {}, {
    host: 'builtin',
    noResult: true,
  });
  assert.match(message(plain.result), /기록에 아직 답이 보이지 않아요/);
});

test('A call that already has its answer never gets the same keys again', async () => {
  const form = new Form348(ONE.questions);
  const h = await harness(form, ONE, { host: 'builtin', hooks: askHooks });
  try {
    const event = asking(request(ONE));
    const target = { ...h.target, hasResult: async () => true };
    const r = await answerRequest(claudeCodePrompts, event, target, {
      eventId: event.id,
      kind: 'question',
      callId: 'toolu_q',
      answers: [{ options: [0] }],
    }).catch((e: Error) => e);
    assert.match(message(r), /이미 답이 들어갔어요/);
    assert.deepEqual(form.keys, []);
  } finally {
    await h.done();
  }
});
