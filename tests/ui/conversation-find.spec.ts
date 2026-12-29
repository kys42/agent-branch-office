import { expect, test, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { OfficeEvent, Snapshot } from '../../src/shared/types';

// Finding words in a card's conversation (#576): the row, its keys, what is searched and marked,
// folded and earlier messages, and a conversation that goes on meanwhile.

const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
test.use({ userAgent: MAC });

const START = Date.now() - 6 * 3600_000;
type Said = Partial<OfficeEvent> & { text: string };
/** Messages a minute apart (`m0`, `m1`, …), the person's and the agent's in turn. */
const talk = (said: (string | Said)[]): OfficeEvent[] =>
  said.map((x, i) => ({
    id: `m${i}`,
    kind: i % 2 ? 'assistant' : 'user',
    ...(i % 2 ? { phase: 'final' as const } : {}),
    at: START + i * 60_000,
    sourceRef: 'fixture',
    ...(typeof x === 'string' ? { text: x } : x),
  }));
const filler = (n: number) => `${n}번째 이야기예요. ${'그냥 하는 말이에요. '.repeat(6)}`;
const LONG = '앞부분은 이렇게 시작해요. '.repeat(40);

async function mock(page: Page, full: OfficeEvent[], change?: (s: Snapshot) => void) {
  const snapshot = demoSnapshot();
  snapshot.notices = [];
  for (const s of snapshot.sessions) s.activity = undefined;
  snapshot.sessions[0].events = full.slice(-4);
  change?.(snapshot);
  await page.addInitScript(
    ({ snapshot, full }) => {
      const w = window as any;
      w.full = full;
      w.reads = [];
      w.cardCalls = [];
      w.delay = 0;
      w.office = {
        snapshot: async () => structuredClone(snapshot),
        preferences: async (patch: any) => {
          Object.assign(snapshot.preferences, patch);
          return structuredClone(snapshot);
        },
        detail: async (id: string, p: { before?: string; limit?: number } = {}) => {
          const s = snapshot.sessions.find((s) => s.id === id)!;
          if (id !== snapshot.sessions[0].id) return structuredClone({ ...s, olderEvents: false });
          if (p.before) {
            w.reads.push([p.before, p.limit ?? 40]);
            await new Promise((r) => setTimeout(r, w.delay));
          }
          const end = p.before ? w.full.findIndex((e: any) => e.id === p.before) : w.full.length;
          const from = Math.max(0, end - (p.limit ?? 40));
          const events = w.full.slice(from, end);
          return structuredClone({ ...s, events, olderEvents: from > 0, notices: [] });
        },
        visit: async () => structuredClone(snapshot),
        artifacts: async () => [],
        terminalSend: async () => true,
        terminals: async (ids: string[]) =>
          Object.fromEntries(
            ids.map((id) => [id, { kind: 'tmux', status: 'idle', canSend: true }]),
          ),
        send: async () => ({ status: 'sent', message: '' }),
        liveReplies: (id: string, cb: any) => {
          if (id === snapshot.sessions[0].id) w.write = cb;
          cb([]);
          return () => {};
        },
        subscribe: (cb: any) => {
          w.publish = () => {
            snapshot.version++;
            cb(structuredClone(snapshot));
          };
          w.say = (text: string) => {
            w.full.push({
              id: `m${w.full.length}`,
              kind: 'assistant',
              phase: 'final',
              at: Math.max(Date.now(), w.full.at(-1).at + 1000),
              text,
              sourceRef: 'fixture',
            });
            snapshot.sessions[0].events = w.full.slice(-4);
            snapshot.sessions[0].updatedAt = Date.now();
            w.publish();
          };
          w.prefer = (patch: any) => {
            Object.assign(snapshot.preferences, patch);
            w.publish();
          };
          return () => {};
        },
        onCard: (cb: any) => {
          w.showCard = (id: string) => cb({ id });
          setTimeout(() => w.showCard(snapshot.sessions[0].id), 20);
          return () => {};
        },
        cardState: async () => ({ pinned: false, pin: 'off', positionRemembered: false }),
        card: async (action: string) => {
          if (!['key', 'focus'].includes(action)) w.cardCalls.push(action);
        },
      };
    },
    { snapshot, full },
  );
}

async function card(page: Page, full: OfficeEvent[], change?: (s: Snapshot) => void) {
  await page.setViewportSize({ width: 480, height: 760 });
  await mock(page, full, change);
  await page.goto('/#card');
  await expect(message(page, full.at(-1)!.id)).toBeVisible();
  await expect.poll(() => bottomGap(page)).toBeLessThan(2);
}

/**
 * For hundreds of messages drawn or looked through, or a slowed CPU: how long it takes there says
 * nothing. What must be fast is measured by itself.
 */
const patient = expect.configure({ timeout: 60_000 });
const message = (page: Page, id: string) => page.locator(`[data-event-id="${id}"]`);
const field = (page: Page) => page.locator('.terminal-send-chat textarea');
const row = (page: Page) => page.getByRole('search');
const box = (page: Page) => row(page).getByRole('textbox', { name: '대화에서 찾기' });
const count = (page: Page) => row(page).locator('.term-find-count');
const back = (page: Page) => row(page).locator('.conversation-find-back');
const scroller = (page: Page) => page.locator('.inspector-scroll');
const bottomGap = (page: Page) =>
  scroller(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
const topOf = (page: Page, id: string) =>
  message(page, id).evaluate((el) => Math.round(el.getBoundingClientRect().top));
const reads = (page: Page) => page.evaluate(() => (window as any).reads as [string, number][]);

/** A message is within a pixel of where it was. */
const stays = (page: Page, id: string, place: number) =>
  expect.poll(async () => Math.abs((await topOf(page, id)) - place)).toBeLessThanOrEqual(1);
const toggleOf = (page: Page, id: string) => message(page, id).locator('.message-expand');
/** Types as a Korean keyboard does: the last syllable stays unfinished until the next key. */
async function composer(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return {
    compose: (text: string) =>
      cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      }),
    commit: (text: string) => cdp.send('Input.insertText', { text }),
  };
}

/** What the browser marks: every other match, and the current one (its message and its text). */
const marks = (page: Page) =>
  page.evaluate(() => {
    const words = (r: StaticRange) => {
      const range = document.createRange();
      range.setStart(r.startContainer, r.startOffset);
      range.setEnd(r.endContainer, r.endOffset);
      return range.toString();
    };
    const all = [...(CSS.highlights.get('card-find') ?? [])] as StaticRange[];
    const [current] = [...(CSS.highlights.get('card-find-current') ?? [])] as StaticRange[];
    return {
      others: all.map(words),
      current: current && words(current),
      in: current?.startContainer.parentElement
        ?.closest('[data-event-id]')
        ?.getAttribute('data-event-id'),
    };
  });
/** The current match is on screen: below the row, inside the conversation. */
const inSight = (page: Page) =>
  page.evaluate(() => {
    const [r] = [...(CSS.highlights.get('card-find-current') ?? [])] as StaticRange[];
    if (!r) return false;
    const range = document.createRange();
    range.setStart(r.startContainer, r.startOffset);
    range.setEnd(r.endContainer, r.endOffset);
    const at = range.getBoundingClientRect();
    const view = document.querySelector('.inspector-scroll')!.getBoundingClientRect();
    const top = document.querySelector('.conversation-find')!.getBoundingClientRect().bottom;
    return at.height > 0 && at.top >= top && at.bottom <= view.bottom;
  });

async function find(page: Page, words: string, shown: string) {
  if (!(await row(page).count())) await page.keyboard.press('Meta+f');
  await expect(box(page)).toBeFocused();
  await box(page).fill(words);
  await expect(count(page)).toHaveText(shown);
}

test('⌘F opens the row; matches are counted and marked, stepping goes round, Esc gives the keys back', async ({
  page,
}) => {
  const said = Array.from({ length: 20 }, (_, i) => filler(i));
  said[3] = `첫 바나나. ${filler(3)}`;
  said[9] = `바나나 두 개, 바나나 세 개. ${filler(9)}`;
  said[18] = `마지막 바나나. ${filler(18)}`;
  await card(page, talk(said));
  await field(page).click();
  await field(page).fill('쓰던 글');
  const before = await topOf(page, 'm18');
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toBeFocused();
  await expect(back(page)).toHaveCount(0);
  // The row takes its own room without moving what is read.
  expect(Math.abs((await topOf(page, 'm18')) - before)).toBeLessThanOrEqual(1);

  // The newest match first: the conversation opens at its end.
  await box(page).fill('바나나');
  await expect(count(page)).toHaveText('4/4');
  expect(await marks(page)).toEqual({
    others: ['바나나', '바나나', '바나나'],
    current: '바나나',
    in: 'm18',
  });
  expect(await inSight(page)).toBe(true);

  // As in the terminals: Enter goes down and round to the top, Shift+Enter up; ⌘G the same.
  await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText('3/4');
  expect((await marks(page)).in).toBe('m9');
  expect(await inSight(page)).toBe(true);
  await page.keyboard.press('Meta+Shift+g');
  await expect(count(page)).toHaveText('2/4');
  await page.keyboard.press('Meta+g');
  await expect(count(page)).toHaveText('3/4');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('1/4');
  expect((await marks(page)).in).toBe('m3');
  await expect.poll(() => inSight(page)).toBe(true);
  await row(page).getByRole('button', { name: /^이전/ }).click();
  await expect(count(page)).toHaveText('4/4');
  await row(page).getByRole('button', { name: /^다음/ }).click();
  await expect(count(page)).toHaveText('1/4');

  await box(page).fill('없는말');
  await expect(count(page)).toHaveText('찾는 글자가 없어요');
  expect(await marks(page)).toEqual({ others: [], current: undefined, in: undefined });

  // Past no match, the words from before are at the place they were at.
  await box(page).fill('바나나');
  await expect(count(page)).toHaveText('1/4');

  // Esc closes the row alone: the card stays, and the keys are back in the message box.
  await page.keyboard.press('Escape');
  await expect(row(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('쓰던 글');
  expect(await page.evaluate(() => (window as any).cardCalls)).toEqual([]);
  expect(await page.evaluate(() => CSS.highlights.size)).toBe(0);

  // Opened again: the earlier words, selected and looked up.
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toHaveValue('바나나');
  await expect(count(page)).toHaveText('4');
  expect(
    await box(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]),
  ).toEqual([0, 3]);
});

test('the button finds without the key; Esc outside the row closes it before the card', async ({
  page,
}) => {
  await card(page, talk(['바나나 있어요?', '네, 있어요.']));
  const button = page.getByRole('button', { name: '대화에서 찾기' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(box(page)).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await box(page).fill('바나나');
  await expect(count(page)).toHaveText('1/1');
  // The keys are nowhere in particular: Esc still closes the row first, the card next.
  await message(page, 'm1').locator('.message-bubble').click();
  await page.keyboard.press('Meta+g');
  await expect(count(page)).toHaveText('1/1');
  await page.keyboard.press('Escape');
  await expect(row(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => (window as any).cardCalls)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as any).cardCalls)).toEqual(['close']);
});

test('what is read is searched: rendered text, any case, Korean in pieces; copying stays plain', async ({
  page,
}) => {
  await card(
    page,
    talk([
      'README 를 봐 주세요',
      [
        '## Banana 정리',
        '',
        '**굵은 바**나나와 `code_word`, [설명서](https://example.com/hidden-address)를 봤어요.',
        '',
        '- 하나',
        '- 둘 나',
        '',
        '| 이름 | 값 |',
        '| - | - |',
        '| 가격 | 표안값 |',
        '',
        '```ts',
        'const answer = 42; // code_word',
        '```',
        '',
        `쪼개진 ${'한글'.normalize('NFD')} 이에요 &amp; 끝.`,
      ].join('\n'),
    ]),
  );
  // Across bold, in one paragraph.
  const current = () => expect.poll(async () => (await marks(page)).current);
  await find(page, '바나나와', '1/1');
  await current().toBe('바나나와');
  await expect(message(page, 'm1').locator('strong')).toHaveText('굵은 바');
  await find(page, 'banana', '1/1');
  await current().toBe('Banana');
  await find(page, 'readme', '1/1');
  await current().toBe('README');
  await find(page, '한글', '1/1');
  await current().toBe('한글'.normalize('NFD'));
  await find(page, 'CODE_WORD', '2/2');
  await find(page, '표안값', '1/1');
  await current().toBe('표안값');
  await find(page, '이에요 & 끝', '1/1');
  await current().toBe('이에요 & 끝');
  // The source is not what is read: marks, addresses, list and table signs.
  for (const hidden of ['**', 'hidden-address', '| 이름', '&amp;', '```']) {
    await find(page, hidden, '찾는 글자가 없어요');
    await find(page, '표안값', '1/1');
  }
  // Nor does a match run from one block into the next, or by one of the words alone.
  await find(page, '하나 둘', '찾는 글자가 없어요');
  await find(page, '표안값', '1/1');
  await find(page, '끝 하나', '찾는 글자가 없어요');
  // The page's own text is as it was: a selection copies the words alone.
  await find(page, '설명서', '1/1');
  expect(await message(page, 'm1').locator('mark').count()).toBe(0);
  expect(
    await message(page, 'm1')
      .locator('.message-text p')
      .first()
      .evaluate((el) => el.textContent),
  ).toBe('굵은 바나나와 code_word, 설명서를 봤어요.');
});

test('folded messages, older bubbles and folded work count, and open when stepped to', async ({
  page,
}) => {
  const said: (string | Said)[] = Array.from({ length: 38 }, (_, i) => filler(i));
  // Beyond the 24 the card draws at first.
  said[2] = `숨은보물 하나. ${filler(2)}`;
  said[21] = `${LONG}\n\n그리고 숨은보물 둘.`;
  said[25] = { kind: 'tool', tool: 'Bash', phase: undefined, text: 'echo 숨은보물' };
  said[26] = { kind: 'result', phase: undefined, text: '숨은보물 셋' };
  said[27] = { phase: 'commentary', text: '숨은보물 진행 메모' };
  said[33] = `숨은보물이 앞에 보여요. ${LONG}`;
  await card(page, talk(said));
  const toggle = (id: string) => message(page, id).locator('.message-expand');
  // Tool work is not shown, so it is not searched; the rest is, drawn or not.
  await find(page, '숨은보물', '4/4');
  // Seen while folded: it stays folded.
  expect((await marks(page)).in).toBe('m33');
  await expect(toggle('m33')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle('m21')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText('2/4');
  await expect(toggle('m21')).toHaveAttribute('aria-expanded', 'true');
  expect((await marks(page)).in).toBe('m21');
  expect(await inSight(page)).toBe(true);
  await expect(message(page, 'm2')).toHaveCount(0);
  await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText('1/4');
  expect((await marks(page)).in).toBe('m2');
  expect(await inSight(page)).toBe(true);

  // Progress left out of the conversation is not searched either.
  await page.getByRole('switch', { name: /진행/ }).uncheck();
  await expect(count(page)).toHaveText('1/3');
  await page.getByRole('switch', { name: /진행/ }).check();

  // With the tool log shown, its folded group opens at the match.
  await page.locator('.card-filter-button:not(.card-find-button)').click();
  await page.getByRole('checkbox', { name: /도구 기록 포함/ }).check();
  await expect(count(page)).toHaveText('1/6');
  await expect(page.locator('details.work-group').first()).not.toHaveAttribute('open', '');
  for (const at of ['2/6', '3/6', '4/6']) {
    await box(page).press('Enter');
    await expect(count(page)).toHaveText(at);
  }
  expect((await marks(page)).in).toBe('m26');
  await expect(message(page, 'm26')).toBeVisible();
  await expect.poll(() => inSight(page)).toBe(true);
});

test('messages not loaded are read only when asked for, and shown only once one matches', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const said = Array.from({ length: 700 }, (_, i) => filler(i));
  said[250] = `먼옛날 이야기. ${filler(250)}`;
  said[690] = `가까운 이야기, 먼옛날 이야기. ${filler(690)}`;
  await card(page, talk(said));
  await find(page, '먼옛날', '1/1');
  await patient(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await page.waitForTimeout(300);
  expect(await reads(page)).toEqual([]);

  // Past the oldest match, the messages before the loaded ones are looked through.
  await page.keyboard.press('Shift+Enter');
  await patient(count(page)).toHaveText(/^1\/[12]$/);
  await patient.poll(async () => (await marks(page)).in).toBe('m250');
  expect(await inSight(page)).toBe(true);
  expect(await reads(page)).toEqual([
    ['m660', 200],
    ['m460', 200],
    ['m260', 200],
  ]);
  await patient(message(page, 'm250')).toBeVisible();

  // The card holds 400 messages: the newest gave way, and its button brings them back.
  await patient(count(page)).toHaveText('1/1');
  await page.locator('.new-messages').click();
  await patient(message(page, 'm699')).toBeVisible();
  await patient.poll(async () => (await marks(page)).in).toBe('m690');
  await patient(count(page)).toHaveText('1/1');
});

test('nothing in the earlier messages: the reader stays, and it can be stopped or gone on with', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await card(page, talk(Array.from({ length: 1500 }, (_, i) => filler(i))));
  await scroller(page).evaluate((el) => el.scrollBy(0, -500));
  const seen = await message(page, 'm1493').isVisible();
  expect(seen).toBe(true);
  await page.keyboard.press('Meta+f');
  const place = await topOf(page, 'm1493');
  await box(page).fill('어디에도없는말');
  await patient(count(page)).toHaveText('찾는 글자가 없어요');

  // Stopped while reading: the answer still on its way changes nothing.
  await page.evaluate(() => ((window as any).delay = 400));
  await back(page).getByRole('button').click();
  await patient(back(page)).toContainText('이전 대화에서 찾는 중');
  await patient(box(page)).toBeFocused();
  await back(page).getByRole('button', { name: '그만 찾기' }).click();
  await patient(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await page.waitForTimeout(600);
  expect((await reads(page)).length).toBe(1);

  // A press reads a thousand at most, then says so; the next goes on from there to the start.
  await page.evaluate(() => {
    (window as any).delay = 0;
    (window as any).reads = [];
  });
  await back(page).getByRole('button').click();
  await patient(back(page)).toContainText('이전 대화 1,000개에는 없어요');
  expect((await reads(page)).length).toBe(5);
  await back(page).getByRole('button', { name: '계속 찾기' }).click();
  await patient(back(page)).toContainText('대화 처음까지 찾아봤어요');
  expect((await reads(page)).map(([id]) => id)).toEqual([
    'm1460',
    'm1260',
    'm1060',
    'm860',
    'm660',
    'm460',
    'm260',
    'm60',
  ]);
  // Nothing was added, nothing moved.
  await stays(page, 'm1493', place);
  await patient(message(page, 'm1459')).toHaveCount(0);
  await patient(message(page, 'm1499')).toHaveCount(1);
  // Other words start from the loaded messages again.
  await box(page).fill('100번째');
  await patient(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await patient(count(page)).toHaveText('찾는 글자가 없어요');
  await box(page).press('Shift+Enter');
  await patient.poll(async () => (await marks(page)).in).toBe('m1100');
  expect((await reads(page)).slice(8).map(([id]) => id)).toEqual(['m1460', 'm1260']);
});

test('other messages shown: that the beginning was reached no longer counts', async ({ page }) => {
  test.setTimeout(120_000);
  const said: (string | Said)[] = Array.from({ length: 300 }, (_, i) => filler(i));
  said[60] = { kind: 'tool', tool: 'Bash', phase: undefined, text: 'echo 숨은도구' };
  await card(page, talk(said));
  await find(page, '숨은도구', '찾는 글자가 없어요');
  await back(page).getByRole('button').click();
  await patient(back(page)).toContainText('대화 처음까지 찾아봤어요');
  // Tool work is shown now, so the beginning was not reached with it.
  await page.locator('.card-filter-button:not(.card-find-button)').click();
  await page.getByRole('checkbox', { name: /도구 기록 포함/ }).check();
  await patient(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await box(page).press('Shift+Enter');
  await patient.poll(async () => (await marks(page)).in).toBe('m60');
  await patient.poll(() => inSight(page)).toBe(true);
});

test('other messages shown while looking back: it stops, and lands on nothing left out', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const said: (string | Said)[] = Array.from({ length: 300 }, (_, i) => filler(i));
  said[101] = { phase: 'commentary', text: '지나간 메모예요.' };
  await card(page, talk(said));
  const progress = page.getByRole('switch', { name: /진행/ });
  await find(page, '지나간 메모', '찾는 글자가 없어요');
  await page.evaluate(() => ((window as any).delay = 400));
  await box(page).press('Shift+Enter');
  await patient(back(page)).toContainText('이전 대화에서 찾는 중');
  await progress.uncheck();
  await patient(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await page.waitForTimeout(700);
  await patient(count(page)).toHaveText('찾는 글자가 없어요');
  await page.evaluate(() => ((window as any).delay = 0));
  await box(page).press('Shift+Enter');
  await patient(back(page)).toContainText('대화 처음까지 찾아봤어요');
  // The page on its way then was not added to the conversation: reading started from there again.
  expect((await reads(page)).map(([id]) => id)).toEqual(['m260', 'm260', 'm60']);
});

test('closing lets go of how far back it looked', async ({ page }) => {
  test.setTimeout(120_000);
  await card(page, talk(Array.from({ length: 1500 }, (_, i) => filler(i))));
  await find(page, '어디에도없는말', '찾는 글자가 없어요');
  await back(page).getByRole('button').click();
  await patient(back(page)).toContainText('이전 대화 1,000개에는 없어요');
  await page.keyboard.press('Escape');
  await patient(row(page)).toHaveCount(0);
  await page.keyboard.press('Meta+f');
  await patient(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await back(page).getByRole('button').click();
  await patient(back(page)).toContainText('이전 대화 1,000개에는 없어요');
  expect((await reads(page)).map(([id]) => id).slice(5, 7)).toEqual(['m1460', 'm1260']);
});

test('a conversation that goes on keeps the match and the view; closing follows the end again', async ({
  page,
}) => {
  const said = Array.from({ length: 30 }, (_, i) => filler(i));
  said[12] = `중간 바나나. ${filler(12)}`;
  said[29] = `끝 바나나. ${'긴 답이에요. '.repeat(80)}`;
  await card(page, talk(said));
  await find(page, '바나나', '2/2');
  expect((await marks(page)).in).toBe('m29');
  const newest = await topOf(page, 'm29');
  // The newest message was open only as the newest: it stays open, and where it was.
  await page.evaluate(() => (window as any).say(`새 바나나. ${'또 긴 답. '.repeat(80)}`));
  await expect(count(page)).toHaveText('2/3');
  await expect(message(page, 'm30')).toHaveCount(1);
  await page.waitForTimeout(200);
  expect((await marks(page)).in).toBe('m29');
  expect(Math.abs((await topOf(page, 'm29')) - newest)).toBeLessThanOrEqual(1);

  await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText('1/3');
  const place = await topOf(page, 'm12');
  await page.evaluate(() => (window as any).say('하나 더 왔어요.'));
  await expect(message(page, 'm31')).toHaveCount(1);
  await page.waitForTimeout(200);
  expect(Math.abs((await topOf(page, 'm12')) - place)).toBeLessThanOrEqual(1);
  expect((await marks(page)).in).toBe('m12');
  await expect(page.locator('.new-messages')).toBeVisible();

  // Closed up there, it stays there; at the end, new messages are followed as before.
  await page.keyboard.press('Escape');
  await expect(row(page)).toHaveCount(0);
  expect(Math.abs((await topOf(page, 'm12')) - place)).toBeLessThanOrEqual(1);
  await page.locator('.new-messages').click();
  await expect.poll(() => bottomGap(page)).toBeLessThan(2);
  await page.evaluate(() => (window as any).say(`마지막 말. ${'길게. '.repeat(60)}`));
  await expect(message(page, 'm32')).toHaveCount(1);
  await expect.poll(() => bottomGap(page)).toBeLessThan(2);
});

test('the match in the oldest message drawn stays drawn while messages arrive', async ({
  page,
}) => {
  const said = Array.from({ length: 30 }, (_, i) => filler(i));
  said[6] = `바나나. ${filler(6)}`;
  await card(page, talk(said));
  // 24 are drawn: this is the first of them.
  await expect(message(page, 'm6')).toHaveCount(1);
  await expect(message(page, 'm5')).toHaveCount(0);
  await find(page, '바나나', '1/1');
  await expect.poll(() => inSight(page)).toBe(true);
  const place = await topOf(page, 'm6');
  for (let i = 0; i < 7; i++) {
    await page.evaluate((i) => (window as any).say(`새 말 ${i}`), i);
    await expect(message(page, `m${30 + i}`)).toHaveCount(1);
    expect((await marks(page)).in, `after ${i + 1}`).toBe('m6');
  }
  await expect(count(page)).toHaveText('1/1');
  expect(Math.abs((await topOf(page, 'm6')) - place)).toBeLessThanOrEqual(1);
});

for (const [kind, before, after, open] of [
  ['reads open', 30, 10, 'true'],
  ['keeps a longer preview', 30, 130, 'false'],
] as const)
  test(`a match in the newest message, which ${kind}, is not folded away by the next one`, async ({
    page,
  }) => {
    const said = Array.from({ length: 20 }, (_, i) => filler(i));
    said[19] = `${'앞에 있는 말이에요. '.repeat(before)}바나나. ${'뒤의 말이에요. '.repeat(after)}`;
    await card(page, talk(said));
    const toggle = message(page, 'm19').locator('.message-expand');
    await find(page, '바나나', '1/1');
    await expect(toggle).toHaveAttribute('aria-expanded', open);
    await expect.poll(() => inSight(page)).toBe(true);
    const place = await topOf(page, 'm19');
    await page.evaluate(() => (window as any).say('짧은 새 말.'));
    await expect(message(page, 'm20')).toHaveCount(1);
    expect((await marks(page)).in).toBe('m19');
    expect(await inSight(page)).toBe(true);
    expect(Math.abs((await topOf(page, 'm19')) - place)).toBeLessThanOrEqual(1);
    // Folded by hand, it stays folded; stepping to it opens it again.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.evaluate(() => (window as any).say('또 새 말.'));
    await expect(message(page, 'm21')).toHaveCount(1);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await box(page).press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect((await marks(page)).in).toBe('m19');
  });

test('finding something already in sight, then closing: the end is followed as if nothing happened', async ({
  page,
}) => {
  const said = Array.from({ length: 30 }, (_, i) => filler(i));
  said[29] = '끝 바나나.';
  await card(page, talk(said));
  await find(page, '바나나', '1/1');
  await page.evaluate(() => (window as any).say(`긴 답. ${'이어지는 말이에요. '.repeat(60)}`));
  await expect(message(page, 'm30')).toHaveCount(1);
  await page.waitForTimeout(200);
  expect(await inSight(page)).toBe(true);
  expect(await bottomGap(page)).toBeGreaterThan(200);
  await page.keyboard.press('Escape');
  await expect.poll(() => bottomGap(page)).toBeLessThan(2);
  await expect(page.locator('.new-messages')).toHaveCount(0);
});

test('a reply being written and a message just sent are found too, and stay found once recorded', async ({
  page,
}) => {
  await card(page, talk(['시작해요', '네.', '그럼', '바나나부터 볼게요.']));
  await find(page, '바나나', '1/1');
  const reply = (text: string) => ({
    id: 'w1',
    text,
    state: 'writing',
    startedAt: Date.now(),
    updatedAt: Date.now(),
  });
  const text = '쓰는 중인 바나나 이야기예요.\n\n바나나 하나 더.\n';
  await page.evaluate((r) => (window as any).write([r]), reply(text));
  await expect(page.locator('.message-writing')).toHaveCount(1);
  await expect(count(page)).toHaveText('1/3');
  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('2/3');
  expect(await inSight(page)).toBe(true);
  // The record takes the bubble's place: the same match goes on being the current one.
  await page.evaluate((text) => (window as any).say(text), text);
  await expect(page.locator('.message-writing')).toHaveCount(0);
  await expect(count(page)).toHaveText('2/3');
  expect((await marks(page)).in).toBe('m4');

  await field(page).fill('바나나 보냈어요');
  await field(page).press('Enter');
  await expect(page.locator('.message-pending')).toHaveCount(1);
  await expect(count(page)).toHaveText('2/4');
  expect((await marks(page)).others.length).toBe(3);
});

test('“See new entries” leaves a found match for the end; the next step takes it up again', async ({
  page,
}) => {
  const said = Array.from({ length: 30 }, (_, i) => filler(i));
  said[3] = `바나나. ${filler(3)}`;
  await card(page, talk(said));
  await find(page, '바나나', '1/1');
  await page.evaluate(() => (window as any).say('새 말이에요.'));
  await page.locator('.new-messages').click();
  await expect.poll(() => bottomGap(page)).toBeLessThan(2);
  // Following again, the row still open.
  await page.evaluate((text) => (window as any).say(text), filler(99).repeat(4));
  await expect(message(page, 'm31')).toHaveCount(1);
  await expect.poll(() => bottomGap(page)).toBeLessThan(2);
  await expect(count(page)).toHaveText('1/1');
  await box(page).press('Enter');
  await expect.poll(() => inSight(page)).toBe(true);
});

/**
 * What the count says, asked for in the page: each time an `expect` on an element is not met yet,
 * Playwright reads the whole page for its report, seconds of work in the page's own thread with
 * 400 messages on a slow machine, which holds back the very thing waited for.
 */
const says = (page: Page, what: RegExp) =>
  page.waitForFunction(
    (what) =>
      new RegExp(what).test(
        document.querySelector('.conversation-find .term-find-count')?.textContent ?? '',
      ),
    what.source,
    { timeout: 60_000 },
  );

/** 400 loaded messages of about 1,000 characters, every one holding the words several times. */
async function longCard(page: Page) {
  const long = Array.from({ length: 400 }, (_, i) =>
    [
      `## ${i}번째 정리`,
      `**바나나**는 ${'바나나 우유와 함께 이야기해요. '.repeat(12)}`,
      `- 목록 하나 \`code_${i}\``,
      `- 목록 둘 ${'이어지는 말이에요. '.repeat(20)}`,
      '```ts',
      `const n = ${i}; // ${'x'.repeat(160)}`,
      '```',
    ].join('\n\n'),
  );
  long[0] = `첫마디예요. ${long[0]}`;
  await card(page, talk(long));
  // Found at the very beginning: all of it is loaded and drawn.
  await find(page, '첫마디', '찾는 글자가 없어요');
  await box(page).press('Shift+Enter');
  await says(page, /^1\/1$/);
  await patient(page.locator('[data-event-id]')).toHaveCount(400);
  await box(page).fill('');
}

/** The page's clock goes on by 5 ms each time it is read: the same turns on any machine. */
const steppedClock = (page: Page) =>
  page.evaluate(() => {
    let at = performance.now();
    (window as any).pass = (ms: number) => (at += ms);
    performance.now = () => (at += 5);
  });

test('a step asked for while the messages are still read waits for them; the last one counts', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await longCard(page);
  await page.keyboard.press('Escape');
  await patient(row(page)).toHaveCount(0);
  // Only some are read in a turn, and the turns after the first wait until told.
  await steppedClock(page);
  await page.evaluate(() => {
    const w = window as any;
    const later = window.setTimeout.bind(window);
    const held: (() => void)[] = [];
    w.setTimeout = (run: () => void, ms?: number) =>
      ms === 0 ? held.push(run) && 0 : later(run, ms);
    w.goOn = () => {
      w.setTimeout = later;
      delete (performance as any).now;
      for (const run of held) run();
    };
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.keyboard.press('Meta+f');
  const took = await box(page).evaluate(async (input: HTMLInputElement) => {
    const press = (shiftKey: boolean) => {
      const at = Date.now();
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', shiftKey, bubbles: true, cancelable: true }),
      );
      return Date.now() - at;
    };
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      '바나나 우유와 함께',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(requestAnimationFrame);
    // The first looks the words up; down, then up: only the last is taken.
    press(false);
    await new Promise(requestAnimationFrame);
    return [press(false), press(true)];
  });
  // The keys never wait for the reading, and it says that it goes on.
  expect(Math.max(...took)).toBeLessThan(100);
  await says(page, /^세는 중…$/);
  await page.waitForTimeout(500);
  expect(await count(page).textContent()).toBe('세는 중…');
  await page.evaluate(() => (window as any).goOn());
  await says(page, /\d/);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await patient(count(page)).toHaveText('4799/4800');
  expect((await marks(page)).in).toBe('m399');
});

test('marking, however slow, does not hold back the reading', async ({ page }) => {
  test.setTimeout(240_000);
  await longCard(page);
  await page.keyboard.press('Escape');
  await patient(row(page)).toHaveCount(0);
  await steppedClock(page);
  await page.keyboard.press('Meta+f');
  // Every marking takes far longer than a turn of reading, as on a slow machine.
  const marked = await box(page).evaluate(async (input: HTMLInputElement) => {
    const set = CSS.highlights.set.bind(CSS.highlights);
    let times = 0;
    CSS.highlights.set = (name, marks) => {
      if (name === 'card-find') {
        times++;
        (window as any).pass(300);
      }
      return set(name, marks);
    };
    const shown = document.querySelector('.conversation-find .term-find-count')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      '바나나 우유와 함께',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(requestAnimationFrame);
    // Looked up at once: hardly anything is read yet.
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    while (!/\d/.test(shown.textContent!)) await new Promise((r) => setTimeout(r, 5));
    return times;
  });
  // For the new words, for the match gone to, and once all are read (or something else changed):
  // not at every turn, of which there are dozens.
  expect(marked).toBeLessThanOrEqual(6);
  await patient(count(page)).toHaveText('4800/4800');
  await patient.poll(async () => (await marks(page)).others.length).toBe(4799);
});

test('the words are looked up once typing pauses, not at every key', async ({ page }) => {
  await card(page, talk(['바나나 하나', '바나나 둘', '바람']));
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toBeFocused();
  // The page's clock stands still: however slow the machine, no pause passes by itself.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await box(page).pressSequentially('바나나');
  await page.waitForTimeout(300);
  await expect(count(page)).toHaveText('');
  await page.clock.runFor(100);
  await page.waitForTimeout(100);
  await expect(count(page)).toHaveText('');
  await page.clock.runFor(50);
  await expect(count(page)).toHaveText('2/2');
});

test('typing stays smooth in a long conversation', async ({ page }) => {
  test.setTimeout(240_000);
  await longCard(page);
  await page.evaluate(() => {
    const w = window as any;
    w.keys = [];
    window.addEventListener(
      'input',
      () => {
        const at = performance.now();
        requestAnimationFrame(() =>
          setTimeout(() => w.keys.push(Math.round((performance.now() - at) * 10) / 10)),
        );
      },
      true,
    );
  });
  const words = '바나나 우유와 함께';
  await box(page).pressSequentially(words, { delay: 60 });
  await says(page, /^4800\/4800$/);
  // The count is there from the words before the last key on; its own frame comes a moment later.
  const timed = () => page.evaluate(() => (window as any).keys as number[]);
  await patient.poll(async () => (await timed()).length).toBe(words.length);
  const keys = await timed();
  const middle = keys.toSorted((a, b) => a - b)[Math.floor(keys.length / 2)];
  test.info().annotations.push({
    type: 'typing',
    description: `400 drawn: the frame after a key is there in ${middle} ms (median), ${Math.max(...keys)} ms (worst)`,
  });
  // About 10 ms here: only a key press that is held up by the messages comes near this.
  expect(middle).toBeLessThan(250);
});

test('more of the same words keep the place; new words start at the newest', async ({ page }) => {
  const said = Array.from({ length: 20 }, (_, i) => filler(i));
  said[4] = '바나나 우유';
  said[10] = '바나나 껍질';
  said[16] = '바나나 우유, 사과';
  await card(page, talk(said));
  await find(page, '바나나', '3/3');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText('1/3');
  await box(page).pressSequentially(' 우유');
  await expect(count(page)).toHaveText('1/2');
  expect((await marks(page)).in).toBe('m4');
  await box(page).fill('바나나');
  await expect(count(page)).toHaveText('1/3');
  await box(page).fill('사과');
  await expect(count(page)).toHaveText('1/1');
  await box(page).fill('바나나');
  await expect(count(page)).toHaveText('3/3');
  // Enter before the pause is over looks the words up; it does not also step.
  await box(page).fill('우유');
  await box(page).press('Enter');
  await expect(count(page)).toHaveText('2/2');
});

test('opening and closing the row while scrolled up leaves the text where it is', async ({
  page,
}) => {
  await card(page, talk(Array.from({ length: 60 }, (_, i) => filler(i))));
  await scroller(page).hover();
  await page.mouse.wheel(0, -600);
  await expect.poll(() => bottomGap(page)).toBeGreaterThan(500);
  await expect(message(page, 'm52')).toBeVisible();
  const place = await topOf(page, 'm52');
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Meta+f');
    await expect(row(page)).toHaveCount(1);
    await stays(page, 'm52', place);
    await page.waitForTimeout(100);
    await stays(page, 'm52', place);
    await page.keyboard.press('Escape');
    await expect(row(page)).toHaveCount(0);
    await page.waitForTimeout(100);
    await stays(page, 'm52', place);
  }
});

test('opened again on the words from before, it counts and marks them and moves nothing', async ({
  page,
}) => {
  const said = Array.from({ length: 40 }, (_, i) => filler(i));
  said[2] = `바나나 하나. ${filler(2)}`;
  said[20] = `${LONG}\n\n숨은 바나나.`;
  said[37] = `바나나 셋. ${filler(37)}`;
  await card(page, talk(said));
  await find(page, '바나나', '3/3');
  await page.keyboard.press('Escape');
  await scroller(page).hover();
  await page.mouse.wheel(0, -900);
  await expect.poll(() => bottomGap(page)).toBeGreaterThan(800);
  await page.waitForTimeout(200);
  await expect(message(page, 'm30')).toBeVisible();
  const place = await topOf(page, 'm30');
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toHaveValue('바나나');
  await expect(count(page)).toHaveText('3');
  await page.waitForTimeout(300);
  await stays(page, 'm30', place);
  const seen = await marks(page);
  expect(seen.current).toBeUndefined();
  expect(seen.others.length).toBeGreaterThan(0);
  await expect(toggleOf(page, 'm20')).toHaveAttribute('aria-expanded', 'false');
  // The first Enter goes to the newest, not past it.
  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('3/3');
  expect((await marks(page)).in).toBe('m37');
  await expect.poll(() => inSight(page)).toBe(true);
});

for (const finding of [true, false])
  test(`sending while ${finding ? 'on a found match' : 'scrolled up'} goes to the end and follows the answer`, async ({
    page,
  }) => {
    const said = Array.from({ length: 40 }, (_, i) => filler(i));
    said[20] = `바나나. ${filler(20)}`;
    await card(page, talk(said));
    if (finding) await find(page, '바나나', '1/1');
    else {
      await scroller(page).hover();
      await page.mouse.wheel(0, -1500);
    }
    await expect.poll(() => bottomGap(page)).toBeGreaterThan(1000);
    await page.waitForTimeout(200);
    await field(page).fill('보내는 말이에요');
    await field(page).press('Enter');
    await expect(page.locator('.message-pending')).toHaveCount(1);
    await expect.poll(() => bottomGap(page)).toBeLessThan(2);
    // The office tells of something else, then the answer comes in, longer than the view.
    await page.evaluate(() => (window as any).publish());
    await page.waitForTimeout(150);
    expect(await bottomGap(page)).toBeLessThan(2);
    await page.evaluate((text) => (window as any).say(text), filler(40).repeat(8));
    await expect(message(page, 'm40')).toHaveCount(1);
    await page.waitForTimeout(150);
    expect(await bottomGap(page)).toBeLessThan(2);
    if (!finding) return;
    // The match is still the current one, and the next step goes to it.
    await expect(count(page)).toHaveText('1/1');
    await box(page).press('Enter');
    await expect.poll(() => inSight(page)).toBe(true);
  });

for (const open of [true, false])
  test(`sending after finding far back${open ? '' : ', closing and scrolling on'} brings the newest messages back`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const said = Array.from({ length: 700 }, (_, i) => filler(i));
    said[250] = `먼옛날 이야기. ${filler(250)}`;
    await card(page, talk(said));
    await find(page, '먼옛날', '찾는 글자가 없어요');
    await box(page).press('Shift+Enter');
    await patient.poll(async () => (await marks(page)).in).toBe('m250');
    // The card holds 400 messages: the newest gave way.
    await patient(page.locator('.new-messages')).toBeVisible();
    if (!open) {
      await box(page).press('Escape');
      await scroller(page).hover();
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(200);
    }
    await field(page).fill('보내는 말이에요');
    await field(page).press('Enter');
    await patient(message(page, 'm699')).toBeVisible();
    await patient(page.locator('.new-messages')).toHaveCount(0);
    await patient.poll(() => bottomGap(page)).toBeLessThan(2);
    // Longer than a pause between two readings back: none happens by itself.
    await page.waitForTimeout(1000);
    const read = (await reads(page)).length;
    expect(read).toBe(3);
    await page.evaluate(() => (window as any).say('답이에요'));
    await patient(message(page, 'm700')).toBeInViewport();
    await patient.poll(() => bottomGap(page)).toBeLessThan(2);
  });

test('a pasted text of thousands of characters is looked for without breaking the window', async ({
  page,
}) => {
  const long = '가나다라마바사아자차 '.repeat(600);
  await card(page, talk(['앞말', `${long.slice(0, 400)} 그리고 다른 말.`]));
  await find(page, long, '1/1');
  await expect(box(page)).toHaveValue(long);
  await expect.poll(async () => (await marks(page)).in).toBe('m1');
  await expect(field(page)).toBeVisible();
});

test('typing other words ends the reading for the ones before at once', async ({ page }) => {
  const said = Array.from({ length: 300 }, (_, i) => filler(i));
  said[200] = `먼옛날 이야기. ${filler(200)}`;
  said[210] = `다른말 이야기. ${filler(210)}`;
  await card(page, talk(said));
  await scroller(page).hover();
  await page.mouse.wheel(0, -500);
  await find(page, '먼옛날', '찾는 글자가 없어요');
  await expect(message(page, 'm293')).toBeVisible();
  // The page's clock goes on only as told: the page arrives before the new words are looked up.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  const place = await topOf(page, 'm293');
  await page.evaluate(() => ((window as any).delay = 100));
  await back(page).getByRole('button').click();
  await expect(back(page)).toContainText('이전 대화에서 찾는 중');
  await page.clock.runFor(50);
  await box(page).fill('다른말');
  await expect(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await page.clock.runFor(60);
  await page.waitForTimeout(200);
  await stays(page, 'm293', place);
  await expect(back(page)).toHaveCount(1);
  expect((await reads(page)).length).toBe(1);
  // Pressed before the new words were looked up here: it never reads for the ones before.
  await back(page).getByRole('button').click();
  await expect(count(page)).toHaveText('찾는 글자가 없어요');
  await page.clock.runFor(1000);
  await page.waitForTimeout(100);
  expect((await reads(page)).length).toBe(1);
  await stays(page, 'm293', place);
  await back(page).getByRole('button').click();
  await page.clock.runFor(150);
  await expect.poll(async () => (await marks(page)).in).toBe('m210');
});

test('while messages are still read, it waits for the newest match and does not go to an older one', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const heavy = (i: number) =>
    Array.from(
      { length: 60 },
      (_, k) => `- **${i}-${k}번째** ${'이어지는 말이에요. '.repeat(4)}`,
    ).join('\n');
  const said: (string | Said)[] = Array.from({ length: 40 }, (_, i) => heavy(i));
  // Known by the command above its words, before any message is read.
  said[2] = { text: '/바나나 해 주세요', command: '/바나나' };
  said[5] = `바나나. ${heavy(5)}`;
  await card(page, talk(said));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await page.keyboard.press('Meta+f');
  await patient(box(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await patient(row(page)).toHaveCount(0);
  await page.evaluate(async () => {
    const w = window as any;
    w.first = undefined;
    const button = document.querySelector<HTMLElement>('.card-find-button')!;
    button.click();
    let input: HTMLInputElement | null = null;
    while (!(input = document.querySelector('.conversation-find input')))
      await new Promise(requestAnimationFrame);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      '바나나',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(requestAnimationFrame);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    w.said = [];
    const shown = document.querySelector('.conversation-find .term-find-count')!;
    while (!/\d/.test(shown.textContent!)) await new Promise(requestAnimationFrame);
    w.first = shown.textContent;
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  expect(await page.evaluate(() => (window as any).first)).toBe('2/2');
  await patient.poll(async () => (await marks(page)).in).toBe('m5');
  await patient.poll(() => inSight(page)).toBe(true);
});

test('⌘F with the keys on a link in a message opens the row; its other keys stay its own', async ({
  page,
}) => {
  await card(
    page,
    talk(['어디 있어요?', '[보고서](/tmp/demo/notes.md)와 [자리](https://example.com/a)예요.']),
    undefined,
  );
  await page.evaluate(() => {
    const w = window as any;
    w.opened = [];
    w.office.openLink = async (x: string) => w.opened.push(x);
    w.keys = 0;
    window.addEventListener('keydown', (e) => e.key === 'x' && w.keys++);
  });
  const web = message(page, 'm1').getByRole('link', { name: '자리' });
  await web.click();
  await expect(web).toBeFocused();
  await page.keyboard.press('x');
  expect(await page.evaluate(() => (window as any).keys)).toBe(0);
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(web).toBeFocused();
});

test('Korean typed at a normal pace moves once, when typing rests, and comes back to its place', async ({
  page,
}) => {
  const said = Array.from({ length: 40 }, (_, i) => filler(i));
  said[18] = `바나나 우유. ${filler(18)}`;
  said[24] = `바나나 껍질. ${filler(24)}`;
  said[28] = `바나나 우유. ${filler(28)}`;
  // On the way, each at another place, one of them behind "show more".
  said[31] = `${LONG}\n\n바람이 불어요.`;
  said[34] = `반대로요. ${filler(34)}`;
  await card(page, talk(said));
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toBeFocused();
  await page.waitForTimeout(100);
  // The page's clock goes on only as told: the pace is the same however slow the machine.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.evaluate(() => {
    const w = window as any;
    w.moves = 0;
    document.querySelector('.inspector-scroll')!.addEventListener('scroll', () => w.moves++);
  });
  const moves = () => page.evaluate(() => (window as any).moves as number);
  const ime = await composer(page);
  // Counted all the way, gone to nowhere yet.
  for (const [text, shown] of [
    ['ㅂ', '찾는 글자가 없어요'],
    ['바', '4/4'],
    ['반', '1/1'],
    ['바나', '3/3'],
    ['바난', '찾는 글자가 없어요'],
    ['바나나', '3/3'],
  ]) {
    await ime.compose(text);
    await expect(box(page)).toHaveValue(text);
    await page.clock.runFor(200);
    await expect(count(page)).toHaveText(shown);
    await page.waitForTimeout(50);
    expect(await moves(), text).toBe(0);
    await expect(toggleOf(page, 'm31')).toHaveAttribute('aria-expanded', 'false');
  }
  // Never finished (no compositionend), the last syllable is still gone to.
  await page.clock.runFor(500);
  await expect.poll(() => inSight(page)).toBe(true);
  await expect.poll(moves).toBeGreaterThan(0);
  expect((await marks(page)).in).toBe('m28');

  await ime.commit('바나나');
  await box(page).press('Shift+Enter');
  await box(page).press('Shift+Enter');
  await expect(count(page)).toHaveText('1/3');
  expect((await marks(page)).in).toBe('m18');
  // No match on the way, and a rest there: typing on returns to the same place.
  await page.keyboard.press('Space');
  await page.clock.runFor(200);
  await ime.compose('ㅇ');
  await page.clock.runFor(800);
  await expect(count(page)).toHaveText('찾는 글자가 없어요');
  await ime.compose('우');
  await page.clock.runFor(200);
  await ime.commit('우');
  await ime.compose('유');
  await page.clock.runFor(700);
  await expect(count(page)).toHaveText('1/2');
  await expect.poll(() => inSight(page)).toBe(true);
  expect((await marks(page)).in).toBe('m18');
});

test('Enter that finishes a syllable does not step; the next one goes to the match at once', async ({
  page,
}) => {
  await card(page, talk(['바나나 하나', '바나나 둘', '바나나 셋']));
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toBeFocused();
  const ime = await composer(page);
  await ime.compose('바나나');
  await expect(count(page)).toHaveText('3/3');
  await page.waitForTimeout(700);
  await box(page).dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await page.waitForTimeout(100);
  await expect(count(page)).toHaveText('3/3');
  await box(page).dispatchEvent('keydown', { key: 'Enter', bubbles: true });
  await expect(count(page)).toHaveText('1/3');
});

test('Enter before typing rests goes to the match counted already, not past it', async ({
  page,
}) => {
  await card(page, talk(['바나나 하나', '바나나 둘', '바나나 셋']));
  await page.keyboard.press('Meta+f');
  await expect(box(page)).toBeFocused();
  // The page's clock goes on only as told: well within the pause that composing waits for.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  const ime = await composer(page);
  await ime.compose('바나나');
  await page.clock.runFor(200);
  await expect(count(page)).toHaveText('3/3');
  await box(page).dispatchEvent('keydown', { key: 'Enter', bubbles: true });
  await page.waitForTimeout(100);
  await expect(count(page)).toHaveText('3/3');
  expect((await marks(page)).in).toBe('m2');
  // Gone to by that: the pause passing changes nothing, and the next one goes on.
  await page.clock.runFor(1000);
  await expect(count(page)).toHaveText('3/3');
  await box(page).dispatchEvent('keydown', { key: 'Enter', bubbles: true });
  await expect(count(page)).toHaveText('1/3');
});

test('a message find opened folds again when it goes on; one the person toggled, or closed at, stays', async ({
  page,
}) => {
  const said: (string | Said)[] = Array.from({ length: 24 }, (_, i) => filler(i));
  for (const i of [4, 10, 16]) said[i] = `${LONG}\n\n숨은 바나나 ${i}.`;
  said[6] = { kind: 'tool', tool: 'Bash', phase: undefined, text: 'echo 바나나' };
  await card(page, talk(said));
  await page.locator('.card-filter-button:not(.card-find-button)').click();
  await page.getByRole('checkbox', { name: /도구 기록 포함/ }).check();
  const open = async () =>
    Promise.all(['m4', 'm10', 'm16'].map((id) => toggleOf(page, id).getAttribute('aria-expanded')));
  const group = page.locator('details.work-group');
  await find(page, '바나나', '4/4');
  await expect.poll(open).toEqual(['false', 'false', 'true']);
  await expect.poll(() => inSight(page)).toBe(true);
  await box(page).press('Shift+Enter');
  await expect(count(page)).toHaveText('3/4');
  await expect.poll(open).toEqual(['false', 'true', 'false']);
  await expect.poll(() => inSight(page)).toBe(true);
  // Folded and opened again by hand: the person's now.
  await toggleOf(page, 'm10').click();
  await toggleOf(page, 'm10').click();
  await box(page).press('Shift+Enter');
  await expect(count(page)).toHaveText('2/4');
  await expect(group).toHaveAttribute('open', '');
  await expect.poll(open).toEqual(['false', 'true', 'false']);
  await box(page).press('Shift+Enter');
  await expect(count(page)).toHaveText('1/4');
  await expect(group).not.toHaveAttribute('open', '');
  await expect.poll(open).toEqual(['true', 'true', 'false']);
  await expect.poll(() => inSight(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(row(page)).toHaveCount(0);
  await expect.poll(open).toEqual(['true', 'true', 'false']);
  // Closed with no match left: what find opened is still in sight, so nothing moves.
  await find(page, '숨은 바나나 16', '1/1');
  await expect.poll(open).toEqual(['true', 'true', 'true']);
  await expect.poll(() => inSight(page)).toBe(true);
  for (const words of ['없는말', '']) {
    await box(page).fill(words);
    await expect(count(page)).toHaveText(words && '찾는 글자가 없어요');
    await page.waitForTimeout(200);
    const place = await topOf(page, 'm17');
    await page.keyboard.press('Escape');
    await expect(row(page)).toHaveCount(0);
    await page.waitForTimeout(200);
    await stays(page, 'm17', place);
    expect(await open()).toEqual(['true', 'true', 'true']);
    // Opened again on it, for the next round.
    await toggleOf(page, 'm16').click();
    await expect.poll(open).toEqual(['true', 'true', 'false']);
    await find(page, '숨은 바나나 16', '1/1');
    await expect.poll(open).toEqual(['true', 'true', 'true']);
    await expect.poll(() => inSight(page)).toBe(true);
  }
  // Out of sight it folds, and what is read stays where it is.
  await box(page).fill('없는말');
  await expect(count(page)).toHaveText('찾는 글자가 없어요');
  await scroller(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForTimeout(200);
  await expect(message(page, 'm16')).not.toBeInViewport();
  const place = await topOf(page, 'm23');
  await page.keyboard.press('Escape');
  await expect.poll(open).toEqual(['true', 'true', 'false']);
  await stays(page, 'm23', place);
});

test('earlier messages that cannot be read are told of, and can be tried again', async ({
  page,
}) => {
  const said = Array.from({ length: 100 }, (_, i) => filler(i));
  said[5] = '먼옛날 이야기.';
  await card(page, talk(said));
  await find(page, '먼옛날', '찾는 글자가 없어요');
  await page.evaluate(() => {
    const office = (window as any).office;
    office.read = office.detail;
    office.detail = async () => {
      throw new Error('기록을 읽지 못했어요');
    };
  });
  await back(page).getByRole('button').click();
  await expect(page.getByText('기록을 읽지 못했어요')).toBeVisible();
  await expect(back(page).getByRole('button')).toHaveText('이전 대화에서 더 찾기');
  await page.evaluate(() => {
    const office = (window as any).office;
    office.detail = office.read;
  });
  await back(page).getByRole('button').click();
  await expect.poll(async () => (await marks(page)).in).toBe('m5');
});

test('a file link is found by the path it shows; the unseen footnotes heading is not', async ({
  page,
}) => {
  await card(
    page,
    talk([
      '보고서 있어요?',
      '[보고서](/tmp/demo/quarterly-notes.md)에 있어요.[^1]\n\n[^1]: 각주 설명이에요.',
    ]),
  );
  await expect(message(page, 'm1')).toContainText('/tmp/demo/quarterly-notes.md');
  await find(page, 'quarterly-notes', '1/1');
  await expect.poll(async () => (await marks(page)).current).toBe('quarterly-notes');
  await find(page, '각주 설명', '1/1');
  await expect.poll(async () => (await marks(page)).current).toBe('각주 설명');
  await find(page, 'Footnotes', '찾는 글자가 없어요');
});

test('while bubbles are picked, Esc in the row closes the row and picking goes on', async ({
  page,
}) => {
  await card(page, talk(['바나나 하나', '바나나 둘']));
  await message(page, 'm0').locator('.message-bubble').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '여기부터 선택' }).click();
  const picking = page.getByRole('toolbar', { name: '고른 말풍선' });
  await expect(picking).toBeVisible();
  await find(page, '바나나', '2/2');
  await page.keyboard.press('Escape');
  await expect(row(page)).toHaveCount(0);
  await expect(picking).toBeVisible();
  // The same with the keys nowhere in particular; then the picking, and only then the card.
  await find(page, '바나나', '2');
  await box(page).evaluate((el: HTMLInputElement) => el.blur());
  await page.keyboard.press('Escape');
  await expect(row(page)).toHaveCount(0);
  await expect(picking).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picking).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).cardCalls)).toEqual([]);
});

test.describe('the big office', () => {
  const office = async (page: Page, change?: (s: Snapshot) => void) => {
    await mock(page, talk(['바나나 있어요?', '네, 바나나 있어요.']), change);
    await page.goto('/');
    await expect(page.locator('.speech-bubble').first()).toBeVisible();
  };
  const aside = (page: Page) => page.getByRole('complementary', { name: '동료의 업무 카드' });
  const open = async (page: Page, id: string) => {
    await page.locator(`[data-session-id="${id}"], [data-id="${id}"]`).first().click();
    await expect(aside(page)).toBeVisible();
  };

  test('⌘F finds in the open card from any of its tabs, and does nothing without one', async ({
    page,
  }) => {
    await office(page);
    await page.keyboard.press('Meta+f');
    await expect(row(page)).toHaveCount(0);
    await open(page, 'demo:0');
    await aside(page).getByRole('tab', { name: '작업 정보' }).click();
    // F alone still fits the office.
    await page.evaluate(() =>
      window.addEventListener('office:command', (e) => {
        (window as any).fitted = (e as CustomEvent).detail;
      }),
    );
    await page.keyboard.press('f');
    expect(await page.evaluate(() => (window as any).fitted)).toBe('fit');
    await expect(row(page)).toHaveCount(0);
    await page.keyboard.press('Meta+f');
    await expect(aside(page).getByRole('tab', { name: '대화' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(box(page)).toBeFocused();
    await box(page).fill('바나나');
    await expect(count(page)).toHaveText('2/2');
    // Esc in the row leaves the card open; another tab closes the row.
    await page.keyboard.press('Escape');
    await expect(row(page)).toHaveCount(0);
    await expect(aside(page)).toBeVisible();
    await page.keyboard.press('Meta+f');
    await expect(count(page)).toHaveText('2');
    await aside(page).getByRole('tab', { name: '작업 정보' }).click();
    await aside(page).getByRole('tab', { name: '대화' }).click();
    await expect(row(page)).toHaveCount(0);
  });

  test('under a dialog ⌘F stays out of the card', async ({ page }) => {
    await office(page);
    await open(page, 'demo:0');
    await page.keyboard.press('Meta+k');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Meta+f');
    await page.waitForTimeout(100);
    await expect(row(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.keyboard.press('Meta+f');
    await expect(row(page)).toHaveCount(1);
  });

  test('another colleague or a hidden screen closes the row; hidden, there is nothing to find', async ({
    page,
  }) => {
    await office(page);
    await open(page, 'demo:0');
    await find(page, '바나나', '2/2');
    await open(page, 'demo:1');
    await expect(row(page)).toHaveCount(0);
    await open(page, 'demo:0');
    await expect(row(page)).toHaveCount(0);
    await find(page, '바나나', '2');
    await page.evaluate(() => (window as any).prefer({ privacy: true }));
    await expect(aside(page).locator('.privacy-placeholder')).toBeVisible();
    await expect(row(page)).toHaveCount(0);
    expect(await page.evaluate(() => CSS.highlights.size)).toBe(0);
    await expect(page.getByRole('button', { name: '대화에서 찾기' })).toHaveCount(0);
    await page.keyboard.press('Meta+f');
    await page.waitForTimeout(100);
    await expect(row(page)).toHaveCount(0);
  });
});

test.describe('on Windows', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  });
  test('Ctrl+F and Ctrl+G do the same', async ({ page }) => {
    await card(page, talk(['바나나 하나', '바나나 둘']));
    await page.keyboard.press('Control+f');
    await box(page).fill('바나나');
    await expect(count(page)).toHaveText('2/2');
    await page.keyboard.press('Control+g');
    await expect(count(page)).toHaveText('1/2');
    await page.keyboard.press('Control+Shift+G');
    await expect(count(page)).toHaveText('2/2');
    await expect(row(page).getByRole('button', { name: /Ctrl\+G/ })).toHaveCount(1);
    // In a terminal the same keys are the shell's.
    await page.evaluate(() => {
      const terminal = document.createElement('div');
      terminal.className = 'mini-shell';
      terminal.append(document.createElement('textarea'));
      document.body.append(terminal);
      terminal.querySelector('textarea')!.focus();
    });
    await page.keyboard.press('Control+g');
    await expect(count(page)).toHaveText('2/2');
  });
});
