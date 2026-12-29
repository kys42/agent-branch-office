import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { OfficeNotice, Snapshot } from '../../src/shared/types';

/**
 * A colleague asked for from outside the big office (#574): the next to-do shortcut, the quick
 * switch and a notification all reach the page as one `office:select`. Two colleagues here; the
 * second has an unread final reply.
 */
function office(): Snapshot {
  const snapshot = demoSnapshot();
  const template = snapshot.sessions[0];
  const now = Date.now();
  snapshot.sessions = [0, 1].map((i) => ({
    ...template,
    id: `run-${i}`,
    nativeId: `run-${i}`,
    alias: `동료 ${i}`,
    title: `업무 ${i}`,
    project: 'team-a',
    cwd: '/tmp/team-a',
    workspace: undefined,
    area: undefined,
    officeSeat: i,
    status: 'idle' as const,
    updatedAt: now,
    notes: '',
    events: [],
    activity: undefined,
    actor: undefined,
    origin: undefined,
    relation: undefined,
    parentId: null,
  }));
  snapshot.notices = [
    {
      ...snapshot.notices![0],
      id: 'final-1',
      sessionId: 'run-1',
      eventId: 'final-1',
      kind: 'reply',
      phase: 'final',
      text: '결과',
      at: now - 60_000,
      receivedAt: now - 60_000,
      version: 'v1',
      seenAt: null,
      viewedAt: null,
      dismissedAt: null,
      resolvedAt: null,
      bootstrap: false,
    } as OfficeNotice,
  ];
  // Read as soon as the card is in sight: a card opened out of sight shows at once here.
  Object.assign(snapshot.preferences, {
    privacy: false,
    readDwellSeconds: 0,
    zoneRules: [{ id: 'zone', name: '실험', match: 'path', value: '/tmp/team-b' }],
  });
  return snapshot;
}

async function open(page: Page, url = '/') {
  await page.addInitScript((s) => {
    const w = window as any;
    w.receipts = [];
    w.selected = [];
    w.saved = [];
    w.office = {
      preferences: async (p: any) => {
        w.saved.push(p);
        return structuredClone(s);
      },
      snapshot: async () => structuredClone(s),
      detail: async (id: string) => structuredClone(s.sessions.find((x: any) => x.id === id)),
      visit: async () => structuredClone(s),
      artifacts: async () => [],
      terminals: async () => ({}),
      search: async () => [],
      subscribe: () => () => {},
      handoff: async () => ({ markdown: '# 인수인계', revision: 'r', createdAt: Date.now() }),
      notices: async (receipts: any[], action: string) => {
        w.receipts.push([action, receipts.map((r) => r.id)]);
        return structuredClone(s);
      },
      selected: (id: string | null) => w.selected.push(id),
      onSelect: (cb: any) => {
        w.ask = cb;
        return () => {};
      },
    };
  }, office());
  await page.goto(url);
  await expect.poll(() => page.evaluate(() => !!(window as any).ask)).toBe(true);
}
const ask = (page: Page, id: string) => page.evaluate((id) => (window as any).ask(id), id);
const receipts = (page: Page) => page.evaluate(() => (window as any).receipts as unknown[]);
const card = (page: Page) => page.getByRole('complementary', { name: '동료의 업무 카드' });
const read = [['read', ['final-1']]];
const LATER = '열려 있는 창이나 쓰던 내용을 마무리하면 그 동료를 열어요';

for (const [name, show] of [
  ['the search', (page: Page) => page.keyboard.press('ControlOrMeta+k')],
  ['the keyboard help', (page: Page) => page.keyboard.press('?')],
  [
    'the guide',
    (page: Page) => page.getByRole('button', { name: '사무실 사용 가이드', exact: true }).click(),
  ],
] as const)
  test(`A colleague asked for from outside closes ${name} and shows its card`, async ({ page }) => {
    await open(page);
    await expect(page.locator('.office-pet').first()).toBeVisible();
    await show(page);
    await expect(page.getByRole('dialog')).toBeVisible();
    await ask(page, 'run-1');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card(page)).toContainText('동료 1');
    await expect.poll(() => receipts(page)).toEqual(read);
  });

test('Behind a form the colleague asked for waits: nothing typed is lost, nothing read unseen', async ({
  page,
}) => {
  await open(page);
  await page.locator('.office-pet[data-session-id="run-0"]').click();
  await expect(card(page)).toContainText('동료 0');
  await card(page).getByRole('button', { name: '인수인계 꾸리기' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('textbox').fill('고쳐 쓴 인수인계');
  await ask(page, 'run-1');
  await expect(page.locator('.toast')).toContainText(LATER);
  await page.waitForTimeout(300);
  await expect(form.getByRole('textbox')).toHaveValue('고쳐 쓴 인수인계');
  await expect(card(page)).toContainText('동료 0');
  expect(await receipts(page)).toEqual([]);
  // Done with it: the colleague opens, in sight.
  await form.getByRole('button', { name: '닫기' }).first().click();
  await expect(card(page)).toContainText('동료 1');
  await expect.poll(() => receipts(page)).toEqual(read);
});

test('A note typed in the card and not saved keeps the card until it is saved', async ({
  page,
}) => {
  await open(page);
  await page.locator('.office-pet[data-session-id="run-0"]').click();
  await card(page).getByRole('tab', { name: '기억 메모' }).click();
  await card(page).locator('#notes').fill('아직 저장 안 한 메모');
  await ask(page, 'run-1');
  await expect(page.locator('.toast')).toContainText(LATER);
  await expect(card(page).locator('#notes')).toHaveValue('아직 저장 안 한 메모');
  await expect(card(page)).toContainText('동료 0');
  // The person's own choice of a colleague ends the wait.
  await page.locator('.office-pet[data-session-id="run-1"]').click();
  await expect(card(page)).toContainText('동료 1');
  await page.locator('.office-pet[data-session-id="run-0"]').click();
  await page.waitForTimeout(300);
  await expect(card(page)).toContainText('동료 0');
});

test('Asked for the colleague whose card is open already, nothing has to wait', async ({
  page,
}) => {
  await open(page);
  await page.locator('.office-pet[data-session-id="run-1"]').click();
  await card(page).getByRole('tab', { name: '기억 메모' }).click();
  await card(page).locator('#notes').fill('아직 저장 안 한 메모');
  await ask(page, 'run-1');
  await page.waitForTimeout(300);
  // Counted now: a retrying check would outwait a toast.
  expect(await page.locator('.toast').count()).toBe(0);
  await expect(card(page).locator('#notes')).toHaveValue('아직 저장 안 한 메모');
});

test('A settings field that saves as it is left is saved when a colleague asked for opens', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await page.getByRole('tablist', { name: '설정 분류' }).getByRole('tab', { name: '공간' }).click();
  await page.getByLabel('실험 구역 이름').fill('새 이름');
  await ask(page, 'run-1');
  await expect(card(page)).toContainText('동료 1');
  await expect(page.locator('.office-pet').first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).saved)).toEqual([
    { zoneRules: [{ id: 'zone', name: '새 이름', match: 'path', value: '/tmp/team-b' }] },
  ]);
});

test('A colleague asked for while in the sample office: back in the live one, at its card', async ({
  page,
}) => {
  await open(page, '/?demo');
  await expect(page.locator('.demo-banner')).toBeVisible();
  await page.locator('.office-pet').first().click();
  await expect(card(page)).toBeVisible();
  // The live office's card is not what is open here (main skips the one it believes in front).
  expect(await page.evaluate(() => (window as any).selected.at(-1))).toBeNull();
  await ask(page, 'run-1');
  await expect(page.locator('.demo-banner')).toHaveCount(0);
  await expect(card(page)).toContainText('동료 1');
  await expect.poll(() => receipts(page)).toEqual(read);
  await expect.poll(() => page.evaluate(() => (window as any).selected.at(-1))).toBe('run-1');
  expect(new URL(page.url()).search).toBe('');
});

test('Leaving the sample office for a colleague, the first tour does not cover its card', async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (/onboarding|guide|tour/i.test(key)) localStorage.removeItem(key);
  });
  await open(page, '/?demo');
  await expect(page.locator('.demo-banner')).toBeVisible();
  await ask(page, 'run-1');
  await expect(card(page)).toContainText('동료 1');
  await page.waitForTimeout(300);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
