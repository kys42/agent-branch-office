import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { Snapshot } from '../../src/shared/types';

/**
 * The dock's card window in the browser, opened on `id`, with the desktop bridge's calls the
 * card menu reaches recorded: hiding, pinning, the built-in terminal's list and its actions.
 */
async function card(
  page: Page,
  opts: {
    id?: string;
    edit?: (s: Snapshot) => void;
    /** Where its terminal was found. */
    terminal?: 'orca' | 'builtin';
    /** The built-in terminal's list names its conversation (it names the newest only). */
    listed?: boolean;
  } = {},
) {
  const snapshot = demoSnapshot();
  opts.edit?.(snapshot);
  await page.setViewportSize({ width: 480, height: 760 });
  await page.addInitScript(
    ({ s, id, kind, listed }) => {
      const w = window as any;
      w.fixture = s;
      w.veils = [];
      w.pins = [];
      w.acts = [];
      w.cardCalls = [];
      const publish = () => w.publish?.(structuredClone(w.fixture));
      const bump = (ids: string[], patch: Record<string, unknown>) => {
        w.fixture = {
          ...w.fixture,
          version: w.fixture.version + 1,
          sessions: w.fixture.sessions.map((x: any) =>
            ids.includes(x.id) ? { ...x, ...patch } : x,
          ),
        };
        publish();
        return structuredClone(w.fixture);
      };
      w.office = {
        snapshot: async () => structuredClone(w.fixture),
        detail: async (sid: string) =>
          structuredClone(w.fixture.sessions.find((x: any) => x.id === sid)),
        visit: async () => structuredClone(w.fixture),
        artifacts: async () => [],
        subscribe: (cb: any) => {
          w.publish = cb;
          return () => {};
        },
        notices: async () => structuredClone(w.fixture),
        veil: async (ids: string[], on: boolean) => {
          w.veils.push([ids, on]);
          return bump(ids, { hiddenAt: on ? Date.now() : null });
        },
        pin: async (ids: string[], on: boolean) => {
          w.pins.push([ids, on]);
          return bump(ids, { pinned: on });
        },
        terminalSend: async () => true,
        send: async () => ({ status: 'sent', message: '보냈어요' }),
        terminals: async (ids: string[]) =>
          Object.fromEntries(
            ids.map((x) => [
              x,
              kind === 'builtin'
                ? { kind: 'builtin', label: '', status: 'idle', canSend: true, canFocus: true }
                : { kind: 'orca', label: 'Orca', status: 'idle', canSend: true, canFocus: true },
            ]),
          ),
        jump: async () => ({ action: 'focused', text: '' }),
        builtinTerminals: {
          list: async () => ({
            supported: true,
            daemon: null,
            hidden: false,
            sessions: [
              {
                id: 'term-1',
                program: 'claude',
                cwd: '/work',
                agents: listed ? [{ id, name: '코코', provider: 'claude' }] : [],
                startedAt: Date.now(),
                pid: 1,
                windowOpen: false,
                attached: 0,
              },
            ],
          }),
          act: async (session: string, action: string) => {
            w.acts.push([session, action]);
            return true;
          },
          manager: async () => {
            w.acts.push(['manager']);
            return '';
          },
        },
        card: async (what: string) => {
          // A press outside a text box asks for the key window (`key`): not a card action here.
          if (what === 'key') return;
          w.cardCalls.push(what);
        },
        cardState: async () => ({ pinned: false, positionRemembered: false }),
        onCardState: () => () => {},
        onCard: (cb: any) => {
          setTimeout(() => cb({ id }), 50);
          return () => {};
        },
      };
    },
    {
      s: snapshot,
      id: opts.id ?? 'demo:0',
      kind: opts.terminal ?? 'orca',
      listed: opts.listed ?? true,
    },
  );
  await page.goto('/#card');
  const aside = page.getByRole('complementary', { name: '동료의 업무 카드' });
  await expect(aside.locator('.card-head h2')).toBeVisible();
  return aside;
}

const openMenu = async (page: Page) => {
  const aside = page.getByRole('complementary', { name: '동료의 업무 카드' });
  await aside.getByRole('button', { name: '카드 메뉴', exact: true }).click();
  return aside.getByRole('menu', { name: '카드 메뉴' });
};

test('The card menu lists what the card has no button for, grouped, and hides it from there', async ({
  page,
}) => {
  const aside = await card(page);
  const menu = await openMenu(page);
  const search = menu.getByRole('searchbox', { name: '이 세션에서 할 수 있는 일 찾기' });
  await expect(search).toBeFocused();
  for (const group of ['열기·이동', '정리', '이름·꾸미기', '복사·인계'])
    await expect(menu.getByRole('group', { name: group })).toBeVisible();
  // The card's own buttons, tabs and action row are not repeated there.
  await expect(menu.getByRole('group', { name: '이 카드' })).toHaveCount(0);
  await expect(
    aside.locator('.card-actions').getByRole('button', { name: 'Orca로 이동' }),
  ).toBeVisible();
  await expect(aside.getByRole('tab', { name: '기억 메모' })).toBeVisible();
  for (const name of [
    'Orca로 이동',
    '큰 사무실에서 보기',
    '대화 보기',
    '작업 정보 보기',
    '기억 메모 보기',
    '산출물 보기',
    '복제해서 새로',
    '이 폴더에서 미니 터미널 열기',
  ])
    await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveCount(0);
  for (const name of [
    '가리기',
    '이 프로젝트 모두 가리기',
    '사무실에 고정',
    '세션 보관',
    '사무실 별명 바꾸기',
    '인수인계 꾸리기',
    '실행 경로 복사',
  ])
    await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveCount(1);
  // Inside the window: a long list scrolls instead of running off its bottom.
  const box = (await menu.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(760);
  await page.screenshot({ path: '.local/card-actions-menu-light.png' });
  // Typing filters; Enter runs the first match: 가리기 hides the colleague as its desk's eye does.
  await search.fill('가리');
  await expect(menu.getByRole('menuitem')).toHaveText([/^가리기/, /이 프로젝트 모두 가리기/]);
  await page.screenshot({ path: '.local/card-actions-menu-search.png' });
  await search.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).veils)).toEqual([[['demo:0'], true]]);
  await expect(page.locator('.dock-card-toast')).toContainText('다음 대화가 올 때까지 가렸어요');
  // The keys are back in the chat box.
  await expect(aside.locator('.card-composer textarea')).toBeFocused();
  // Hidden now: the same item brings them back.
  const again = await openMenu(page);
  await again.getByRole('searchbox').fill('다시');
  await again.getByRole('menuitem', { name: '다시 보기' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).veils.at(-1)))
    .toEqual([['demo:0'], false]);
});

test('The menu works from the keyboard and Esc gives the keys back to the chat box', async ({
  page,
}) => {
  const aside = await card(page);
  const menu = await openMenu(page);
  const search = menu.getByRole('searchbox');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  // ↑ from the first item goes back to the search; typing on an item searches too.
  await page.keyboard.press('ArrowUp');
  await expect(search).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('p');
  await expect(search).toBeFocused();
  await page.keyboard.press('i');
  await page.keyboard.press('n');
  await expect(search).toHaveValue('pin');
  await expect(menu.getByRole('menuitem', { name: '사무실에 고정' })).toBeVisible();
  // Korean words filter from the search box itself.
  await search.fill('고정');
  await expect(menu.getByRole('menuitem', { name: '사무실에 고정' })).toBeVisible();
  await search.fill('없는 항목');
  await expect(menu.getByRole('status')).toHaveText('맞는 항목이 없어요');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(aside.locator('.card-composer textarea')).toBeFocused();
  // Pressing its button asked for the keyboard (on a Mac another app may hold it); Esc closed
  // only the menu, never the card.
  expect(await page.evaluate(() => (window as any).cardCalls)).toEqual(['focus']);
  // Pinning from the menu (the card window's header has no pin button of its own).
  const again = await openMenu(page);
  await again.getByRole('menuitem', { name: '사무실에 고정' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).pins.length)).toBe(1);
});

test('While bubbles are picked the action row is out of sight: the menu lists its actions', async ({
  page,
}) => {
  const aside = await card(page);
  await aside.locator('.conversation-message .message-bubble').first().click({ button: 'right' });
  await page
    .getByRole('menu', { name: '말풍선 메뉴' })
    .getByRole('menuitem', { name: '여기부터 선택' })
    .click();
  await expect(aside.locator('.bubble-share-bar')).toBeVisible();
  await expect(aside.locator('.card-actions')).toBeHidden();
  const menu = await openMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Orca로 이동', exact: true })).toHaveCount(1);
  // The header and the tabs are still in sight: not repeated.
  await expect(menu.getByRole('menuitem', { name: '기억 메모 보기', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '큰 사무실에서 보기', exact: true })).toHaveCount(
    0,
  );
});

test('An agent in the built-in terminal can be ended from the menu; main asks first', async ({
  page,
}) => {
  await card(page, { terminal: 'builtin' });
  const menu = await openMenu(page);
  const end = menu.getByRole('menuitem', { name: /에이전트 종료/ });
  await expect(end).toContainText('끝내기 전에 한 번 더 물어요');
  await expect(menu.getByRole('group', { name: '끝내기' })).toBeVisible();
  await end.click();
  // The built-in terminal's own action: main shows its confirmation before ending anything.
  await expect.poll(() => page.evaluate(() => (window as any).acts)).toEqual([['term-1', 'end']]);
});

test('A conversation the terminal list does not name opens the terminal manager instead', async ({
  page,
}) => {
  await card(page, { terminal: 'builtin', listed: false });
  const menu = await openMenu(page);
  await menu.getByRole('menuitem', { name: /에이전트 종료/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).acts)).toEqual([['manager']]);
  await expect(page.locator('.dock-card-toast')).toContainText('터미널 관리 창에서 끝내 주세요');
});

test("A remote office's teammate keeps the menu; what cannot apply says why", async ({ page }) => {
  await card(page, {
    edit: (s) => {
      s.sessions[0].remote = {
        office: 'home',
        label: '집 사무실',
        tags: [],
        send: false,
        receivedAt: Date.now(),
      } as never;
    },
  });
  const menu = await openMenu(page);
  const pin = menu.getByRole('menuitem', { name: /사무실에 고정/ });
  await expect(pin).toBeDisabled();
  await expect(pin).toContainText('다른 사무실의 동료라 여기서는 할 수 없어요');
  await expect(menu.getByRole('menuitem', { name: '실행 경로 복사' })).toBeEnabled();
  // Enter skips what is off and runs the first that can.
  // (인수인계 꾸리기, off for a remote teammate, comes before 실행 경로 복사 of its group.)
  await menu.getByRole('searchbox').fill('인계');
  await expect(menu.getByRole('menuitem').first()).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).pins)).toEqual([]);
});

test('At a narrow card in dark mode the menu stays inside the window and readable', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await card(page);
  await page.setViewportSize({ width: 380, height: 520 });
  const menu = await openMenu(page);
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(380);
  expect(box.y + box.height).toBeLessThanOrEqual(520);
  // Its list scrolls to reach the last group.
  const last = menu.getByRole('menuitem').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await page.screenshot({ path: '.local/card-actions-menu-dark-narrow.png' });
});

test("The big office's card menu hides the colleague and its project the same way", async ({
  page,
}) => {
  let snapshot = demoSnapshot();
  const veils: [string[], boolean][] = [];
  await page.route('**/api/rpc', (route) => {
    const { method, args } = route.request().postDataJSON();
    if (method === 'veil') {
      veils.push([args[0], args[1]]);
      snapshot = {
        ...snapshot,
        sessions: snapshot.sessions.map((x) =>
          args[0].includes(x.id) ? { ...x, hiddenAt: args[1] ? Date.now() : null } : x,
        ),
      };
    }
    if (method === 'detail')
      return route.fulfill({ json: { result: snapshot.sessions.find((x) => x.id === args[0]) } });
    if (method === 'artifacts') return route.fulfill({ json: { result: [] } });
    return route.fulfill({ json: { result: snapshot } });
  });
  await page.goto('/');
  await page.locator('.office-view-switch').getByRole('button', { name: '리스트' }).click();
  await page.locator('.office-list [data-session-id="demo:1"]').first().click();
  const aside = page.getByRole('complementary', { name: '동료의 업무 카드' });
  await aside.getByRole('button', { name: '카드 메뉴', exact: true }).click();
  const menu = aside.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: '이 프로젝트 모두 가리기' })).toBeVisible();
  // Its header has handing over and the pin: the menu leaves them to it.
  await expect(aside.getByRole('button', { name: '인수인계 꾸리기' })).toBeVisible();
  for (const name of ['인수인계 꾸리기', '사무실에 고정', '큰 사무실에서 보기', '대화 보기'])
    await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveCount(0);
  // Typing on an item searches the menu; the office's own keys (j/k: next colleague) stay out.
  const name = await aside.locator('.card-head h2').textContent();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('j');
  await expect(menu.getByRole('searchbox')).toHaveValue('j');
  await expect(aside.locator('.card-head h2')).toHaveText(name!);
  await menu.getByRole('searchbox').fill('');
  await menu.getByRole('menuitem', { name: '가리기', exact: true }).click();
  await expect.poll(() => veils.at(-1)).toEqual([['demo:1'], true]);
});

test("The card's main button keeps the shared rule: off with its reason while the screen is hidden", async ({
  page,
}) => {
  const aside = await card(page, {
    edit: (s) => {
      s.preferences.privacy = true;
    },
  });
  const main = aside.locator('.card-actions .card-action').first();
  await expect(main).toBeDisabled();
  expect(await main.getAttribute('title')).toBe('화면을 가린 동안은 쓸 수 없어요');
  // The card shows it already: the menu does not list it again.
  const menu = await openMenu(page);
  await expect(menu.getByRole('menuitem', { name: /로 이동/ })).toHaveCount(0);
});

test("The card's main button is on while the screen is shown", async ({ page }) => {
  const aside = await card(page);
  await expect(aside.locator('.card-actions .card-action').first()).toBeEnabled();
});
