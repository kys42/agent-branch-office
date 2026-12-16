import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

// #535: a card's follow-up to a conversation asleep in the built-in terminal. Main wakes it,
// waits for its agent, then sends; the card says so meanwhile and keeps the text when it can't.
// The desktop API is stubbed: no daemon, no agent, nothing typed anywhere.

async function card(page: Page) {
  await page.setViewportSize({ width: 480, height: 760 });
  await page.addInitScript((snapshot) => {
    const w = window as any;
    w.calls = [];
    w.outcome = 'sent';
    w.office = {
      snapshot: async () => structuredClone(snapshot),
      detail: async (id: string) => structuredClone(snapshot.sessions.find((s) => s.id === id)),
      visit: async () => structuredClone(snapshot),
      artifacts: async () => [],
      terminalSend: async () => true,
      // Asleep: nowhere live, a send wakes it (main's asleepTarget).
      terminals: async (ids: string[]) =>
        Object.fromEntries(
          ids.map((id) => [
            id,
            w.awake
              ? { kind: 'builtin', label: 'ao-9', status: 'idle', canSend: true, canFocus: true }
              : {
                  kind: 'builtin',
                  label: '',
                  status: 'asleep',
                  canSend: true,
                  canFocus: false,
                  asleep: true,
                  images: 'attach',
                },
          ]),
        ),
      subscribe: () => () => {},
      onCard: (cb: any) => {
        setTimeout(() => cb({ id: snapshot.sessions[0].id }), 20);
        return () => {};
      },
      card: async () => {},
      inspectDraft: async () => null,
      composerDraft: async () => {
        w.calls.push(['draft']);
        return { kind: 'unknown', reason: 'no-terminal' };
      },
      send: async (id: string, text: string) => {
        w.calls.push(['send', id, text]);
        // Main is waking it and waiting for its agent: held until the test lets it finish.
        await new Promise<void>((resolve) => (w.finish = resolve));
        if (w.outcome === 'withdrawn')
          throw new Error(
            '깨우지 않았어요 · 화면 내용 숨기기가 켜졌어요. 보내지 않았고 쓴 글은 그대로 있어요.',
          );
        if (w.outcome === 'not-ready')
          throw new Error(
            '깨웠지만 입력을 받을 준비가 제때 되지 않아 보내지 않았어요. 쓴 글은 그대로 있으니 잠시 뒤 다시 보내 주세요.',
          );
        w.awake = true;
        return { status: 'sent', message: '깨워서 보냈어요 · Claude에 보냈어요' };
      },
    };
  }, demoSnapshot());
  await page.goto('/#card');
  await expect(input(page)).toBeVisible();
}

const input = (page: Page) => page.locator('.terminal-send-chat textarea');
const bar = (page: Page) => page.locator('.terminal-send-bar small');

test('an asleep session: the box says a send wakes it; sending shows 깨우는 중 then 보냈어요', async ({
  page,
}) => {
  await card(page);
  await expect(bar(page)).toContainText('내장 터미널 · 잠듦');
  await expect(input(page)).toHaveAttribute('placeholder', /잠든 세션이에요 · 보내면/);
  await input(page).fill('이어서 테스트 돌려 줘');
  await input(page).press('Enter');
  await expect(page.locator('.terminal-send-waking')).toHaveText('깨우는 중… 준비되면 보내요');
  await page.locator('.terminal-send').screenshot({ path: '.local/asleep-send-waking.png' });
  await page.evaluate(() => (window as any).finish());
  await expect(page.getByText('깨워서 보냈어요 · Claude에 보냈어요')).toBeVisible();
  await expect(input(page)).toHaveValue('');
  await expect(page.locator('.terminal-send-waking')).toHaveCount(0);
  const calls = await page.evaluate(() => (window as any).calls);
  expect(calls.filter((c: string[]) => c[0] === 'send')).toEqual([
    ['send', expect.any(String), '이어서 테스트 돌려 줘'],
  ]);
  // No screen to read while it sleeps: the box preview never asked.
  expect(calls.filter((c: string[]) => c[0] === 'draft')).toEqual([]);
});

test('woken but not ready in time: nothing sent, the reason shown and the text kept', async ({
  page,
}) => {
  await card(page);
  await page.evaluate(() => ((window as any).outcome = 'not-ready'));
  await input(page).fill('준비되면 보내야 할 말');
  await input(page).press('Enter');
  await expect(page.locator('.terminal-send-waking')).toBeVisible();
  await page.evaluate(() => (window as any).finish());
  await expect(page.locator('.terminal-send-error')).toContainText(
    '입력을 받을 준비가 제때 되지 않아 보내지 않았어요',
  );
  await expect(input(page)).toHaveValue('준비되면 보내야 할 말');
  await expect(page.locator('.terminal-send-waking')).toHaveCount(0);
});

test('the wake called off while it waited (screen hidden meanwhile): "깨우지 않았어요", the text kept (#535 review)', async ({
  page,
}) => {
  await card(page);
  await page.evaluate(() => ((window as any).outcome = 'withdrawn'));
  await input(page).fill('깨우면 보낼 말');
  await input(page).press('Enter');
  await expect(page.locator('.terminal-send-waking')).toBeVisible();
  await page.evaluate(() => (window as any).finish());
  await expect(page.locator('.terminal-send-error')).toContainText(
    '깨우지 않았어요 · 화면 내용 숨기기가 켜졌어요',
  );
  await expect(input(page)).toHaveValue('깨우면 보낼 말');
});
