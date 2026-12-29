import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { LiveReply } from '../../src/shared/live-reply';
import type { OfficeEvent } from '../../src/shared/types';

/** The card with a made-up conversation; `write` and `record` play the session and its record. */
async function open(
  page: Page,
  opts: { liveReply?: boolean; privacy?: boolean; office?: boolean } = {},
) {
  await page.setViewportSize(
    opts.office ? { width: 1440, height: 900 } : { width: 480, height: 700 },
  );
  const snapshot = demoSnapshot();
  const at = Date.now() - 60_000;
  const events: OfficeEvent[] = Array.from({ length: 8 }, (_, i) => ({
    id: `e${i}`,
    kind: i % 2 ? 'assistant' : 'user',
    ...(i % 2 && { phase: 'final' as const }),
    at: at + i * 1000,
    text: i % 2 ? `이전 답변 ${i} ${'가나다라 '.repeat(40)}` : `요청 ${i}`,
    sourceRef: 'f',
  }));
  snapshot.notices = [];
  snapshot.sessions[0].events = events;
  snapshot.sessions[0].status = 'work';
  snapshot.sessions[0].activity = undefined;
  if (opts.liveReply === false) snapshot.preferences.liveReply = false;
  if (opts.privacy) snapshot.preferences.privacy = true;
  await page.addInitScript(
    ({ snapshot, events }) => {
      const w = window as any;
      const id = snapshot.sessions[0].id;
      let tell: ((list: unknown[]) => void) | null = null;
      let publish = (_: unknown) => {};
      w.watching = 0;
      w.write = (list: unknown[]) => tell?.(list);
      w.record = (event: any) => {
        events.push({ kind: 'assistant', sourceRef: 'f', at: Date.now(), ...event });
        snapshot.sessions[0].events = [...events];
        snapshot.version++;
        publish(structuredClone(snapshot));
      };
      w.office = {
        snapshot: async () => structuredClone(snapshot),
        detail: async (of: string) => ({
          ...structuredClone(snapshot.sessions.find((s) => s.id === of)!),
          olderEvents: false,
          notices: [],
        }),
        visit: async () => structuredClone(snapshot),
        artifacts: async () => [],
        subscribe: (cb: any) => {
          publish = cb;
          return () => {};
        },
        liveReplies: (of: string, cb: any) => {
          if (of !== id) return () => {};
          w.watching++;
          tell = cb;
          cb([]);
          return () => {
            w.watching--;
            tell = null;
          };
        },
        onCard: (cb: any) => {
          setTimeout(() => cb({ id }), 20);
          return () => {};
        },
      };
    },
    { snapshot, events },
  );
  await page.goto(
    opts.office ? `/#session=${encodeURIComponent(snapshot.sessions[0].id)}` : '/#card',
  );
  if (!opts.privacy) await expect(page.locator('[data-event-id="e7"]')).toBeVisible();
}

const START = Date.now() + 60_000;
const reply = (text: string, over: Partial<LiveReply> = {}): LiveReply => ({
  id: 'm1',
  text,
  state: 'writing',
  startedAt: START,
  updatedAt: START + 100,
  ...over,
});
const write = (page: Page, ...list: LiveReply[]) =>
  page.evaluate((l) => (window as any).write(l), list);
const record = (page: Page, event: Partial<OfficeEvent>) =>
  page.evaluate((e) => (window as any).record(e), { at: START + 100, ...event });
const writing = (page: Page) => page.locator('.message-writing');
const fromBottom = (page: Page) =>
  page
    .locator('.inspector-scroll')
    .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => `${i + 1}번째 문단입니다. ${'설명을 이어 갑니다 '.repeat(6)}`)
    .join('\n\n')
    .concat('\n');

test('a reply grows while written, then the record takes the same bubble', async ({ page }) => {
  await open(page);
  await write(page, reply('첫 문단입니다.\n'));
  await expect(writing(page)).toHaveCount(1);
  await expect(writing(page)).toContainText('작성 중');
  await write(page, reply(lines(14)));
  await expect(writing(page)).toContainText('14번째 문단');
  await expect.poll(() => fromBottom(page)).toBeLessThan(2);

  // Same element, same height, same place, one copy: nothing blinks and nothing jumps.
  const before = await writing(page).evaluate((el) => {
    (el as any).mark = 'same';
    const r = el.getBoundingClientRect();
    return { top: r.top, height: r.height };
  });
  // The reader selects a paragraph: it stays selected through the handover.
  await writing(page)
    .locator('p')
    .nth(12)
    .evaluate((p) => window.getSelection()!.selectAllChildren(p));
  const chosen = await page.evaluate(() => String(window.getSelection()));
  expect(chosen).toContain('13번째');
  await page.evaluate(() => {
    const w = window as any;
    w.copies = [];
    new MutationObserver(() =>
      w.copies.push(
        [...document.querySelectorAll('.conversation-message')].filter((m) =>
          m.textContent!.includes('14번째 문단'),
        ).length,
      ),
    ).observe(document.querySelector('.conversation')!, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  });
  await record(page, { id: 'n1', phase: 'final', text: lines(14).trim() });
  const done = page.locator('[data-event-id="n1"]');
  await expect(done).toBeVisible();
  await expect(writing(page)).toHaveCount(0);
  const after = await done.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { mark: (el as any).mark, top: r.top, height: r.height };
  });
  expect(after.mark).toBe('same');
  expect(Math.abs(after.height - before.height)).toBeLessThan(2);
  expect(Math.abs(after.top - before.top)).toBeLessThan(2);
  expect(await page.evaluate(() => (window as any).copies)).not.toContain(0);
  expect(await page.evaluate(() => Math.max(...(window as any).copies))).toBe(1);
  expect(await page.evaluate(() => String(window.getSelection()))).toBe(chosen);

  // The app lets go of it later: the message stays as it is.
  await write(page);
  await expect(done).toContainText('14번째 문단');
});

test('a long reply stays open until something newer is recorded, or as the person left it', async ({
  page,
}) => {
  await open(page);
  const say = async (n: number) => {
    const at = START + n * 10_000;
    const id = `m${n}`;
    await write(page, reply(lines(14), { id, startedAt: at, updatedAt: at + 100 }));
    await expect(writing(page)).toContainText('14번째 문단');
    await record(page, { id: `n${n}`, phase: 'final', text: lines(14).trim(), at: at + 100 });
    await expect(writing(page)).toHaveCount(0);
    await expect(message(n)).toContainText('14번째 문단');
  };
  const message = (n: number) => page.locator(`[data-event-id="n${n}"]`);
  await say(1);
  await write(page);
  await expect(message(1)).toContainText('14번째 문단');
  await say(2);
  await expect(message(1)).not.toContainText('14번째 문단');
  // Opened by the person: it stays so.
  await message(1).locator('[aria-expanded="false"]').click();
  await expect(message(1)).toContainText('14번째 문단');
  await say(3);
  await expect(message(1)).toContainText('14번째 문단');
  await expect(message(2)).not.toContainText('14번째 문단');
});

test('another agent’s message arrives while a reply is written: the reply goes on, then stays open', async ({
  page,
}) => {
  await open(page);
  await write(page, reply(lines(3)));
  await writing(page).evaluate((el) => ((el as any).mark = 'same'));
  const note = (id: string, at: number, from: string) =>
    record(page, { id, kind: 'agent', agent: { from }, text: '검토를 마쳤어요.', at });
  await note('a1', START + 200, 'reviewer');
  await note('a2', START + 300, 'tester');
  await expect(page.locator('.message-agent')).toHaveCount(2);
  await expect(writing(page)).toHaveCount(1);
  const whole = { updatedAt: START + 3000 };
  await write(page, reply(lines(14), whole));
  await expect(writing(page)).toContainText('14번째 문단');
  await write(page, reply(lines(14), { ...whole, state: 'done' }));
  await note('a3', START + 5000, 'reviewer');
  await expect(page.locator('.message-agent')).toHaveCount(3);
  await expect(writing(page)).toHaveCount(1);
  await record(page, { id: 'n1', phase: 'final', text: lines(14).trim(), at: START + 3100 });
  const done = page.locator('[data-event-id="n1"]');
  await expect(writing(page)).toHaveCount(0);
  expect(await done.evaluate((el) => (el as any).mark)).toBe('same');
  // Not newer in the sense of what reads open, before or after it.
  await note('a4', START + 6000, 'tester');
  await expect(page.locator('.message-agent')).toHaveCount(4);
  await expect(done).toContainText('14번째 문단');
});

test('a first match that does not hold is taken back: every bubble once', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await open(page);
  const at = { startedAt: START + 200, updatedAt: START + 250 };
  await write(page, reply('Checking', at));
  await expect(writing(page)).toHaveCount(1);
  await record(page, { id: 'a', phase: 'commentary', text: 'Checking A', at: START + 100 });
  await expect(writing(page)).toHaveCount(0);
  await write(page, reply('Checking B', at));
  await expect(writing(page)).toContainText('Checking B');
  await expect(page.locator('[data-event-id="a"]')).toContainText('Checking A');
  await record(page, { id: 'b', phase: 'commentary', text: 'Checking B', at: START + 300 });
  await expect(writing(page)).toHaveCount(0);
  await write(page);
  const said = page.locator('.conversation-message', { hasText: 'Checking' });
  await expect(said).toHaveCount(2);
  const groups = await page
    .locator('.conversation-message[data-group-id]')
    .evaluateAll((all) => all.map((el) => el.getAttribute('data-group-id')));
  expect(new Set(groups).size).toBe(groups.length);
  expect(errors.filter((e) => e.includes('same key'))).toEqual([]);
});

test('a reader further up is left alone', async ({ page }) => {
  await open(page);
  await write(page, reply(lines(3)));
  await expect(writing(page)).toHaveCount(1);
  const scroll = page.locator('.inspector-scroll');
  await scroll.hover();
  await page.mouse.wheel(0, -500);
  await expect.poll(() => fromBottom(page)).toBeGreaterThan(200);
  const top = () =>
    page.locator('[data-event-id="e5"]').evaluate((e) => e.getBoundingClientRect().top);
  const at = await top();
  await write(page, reply(lines(20)));
  await expect(writing(page)).toContainText('20번째');
  expect(Math.abs((await top()) - at)).toBeLessThan(2);
  await record(page, { id: 'n1', phase: 'final', text: lines(20).trim() });
  await expect(page.locator('[data-event-id="n1"]')).toHaveCount(1);
  expect(Math.abs((await top()) - at)).toBeLessThan(2);
});

test('selecting in a growing reply holds it until the selection is gone', async ({ page }) => {
  await open(page);
  await write(page, reply('고르는 중인 문장\n'));
  await writing(page)
    .locator('p')
    .evaluate((p) => window.getSelection()!.selectAllChildren(p));
  await write(page, reply('고르는 중인 문장\n이어진 문장\n'));
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => String(window.getSelection()))).toBe('고르는 중인 문장');
  await expect(writing(page)).not.toContainText('이어진');
  // Recorded while the reader still selects: it waits for them too.
  await record(page, { id: 'n1', phase: 'final', text: '고르는 중인 문장\n이어진 문장\n끝' });
  const done = page.locator('[data-event-id="n1"]');
  await expect(done).toHaveCount(1);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => String(window.getSelection()))).toBe('고르는 중인 문장');
  await page.evaluate(() => window.getSelection()!.removeAllRanges());
  await expect(done).toContainText('이어진 문장');
  await expect(done).toContainText('끝');
});

test('unfinished markdown renders; tools between, then the next message', async ({ page }) => {
  await open(page);
  await write(page, reply('**순서**\n\n- 하나\n- 둘\n\n```ts\nconst a = 1;\n'));
  await expect(writing(page).locator('strong')).toHaveText('순서');
  await expect(writing(page).locator('li')).toHaveCount(2);
  await expect(writing(page).locator('pre')).toContainText('const a = 1;');
  const first = reply('확인했습니다.', { state: 'done' });
  await write(page, first);
  await record(page, { id: 'n1', phase: 'commentary', text: '확인했습니다.' });
  await record(page, { id: 't1', kind: 'tool', tool: 'Bash', text: 'Bash', at: START + 300 });
  await expect(writing(page)).toHaveCount(0);
  const second = reply('확인했습니다.', {
    id: 'm2',
    startedAt: START + 900,
    updatedAt: START + 900,
  });
  await write(page, first, second);
  await expect(writing(page)).toHaveCount(1);
  const said = page.locator('.conversation-message', { hasText: '확인했습니다.' });
  await expect(said).toHaveCount(2);
  // Recorded a second after the first, in the same words: still two.
  await record(page, { id: 'n2', phase: 'commentary', text: '확인했습니다.', at: START + 950 });
  await expect(writing(page)).toHaveCount(0);
  await expect(said).toHaveCount(2);
  await write(page);
  await expect(said).toHaveCount(2);
});

test('stopped by the person, or ended without a word: it goes', async ({ page }) => {
  await open(page);
  await write(page, reply('쓰다가 멈춘 글\n'));
  await expect(writing(page)).toHaveCount(1);
  await record(page, {
    id: 'x1',
    kind: 'lifecycle',
    lifecycle: 'aborted',
    text: '중단',
    at: START + 600,
  });
  await expect(writing(page)).toHaveCount(0);
  await write(
    page,
    reply('다른 글\n', { id: 'm3', startedAt: START + 5000, updatedAt: START + 5000 }),
  );
  await expect(writing(page)).toHaveCount(1);
  await write(page);
  await expect(writing(page)).toHaveCount(0);
});

test('the big office shows it too', async ({ page }) => {
  await open(page, { office: true });
  await write(page, reply('큰 사무실에서도 보여요.\n'));
  await expect(writing(page)).toContainText('큰 사무실에서도');
});

test('setting off: never asked for', async ({ page }) => {
  await open(page, { liveReply: false });
  expect(await page.evaluate(() => (window as any).watching)).toBe(0);
});

test('the screen hidden: never asked for', async ({ page }) => {
  await open(page, { privacy: true });
  await expect(page.locator('.privacy-placeholder')).toBeVisible();
  expect(await page.evaluate(() => (window as any).watching)).toBe(0);
});
