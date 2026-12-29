import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { OfficeNotice, Snapshot } from '../../src/shared/types';

/**
 * A colleague asked for from outside the big office (#574): the next to-do shortcut, the quick
 * switch and a notification all reach the page as one `office:select`. Three colleagues here; the
 * second has an unread final reply.
 */
function office(): Snapshot {
  const snapshot = demoSnapshot();
  const template = snapshot.sessions[0];
  const now = Date.now();
  snapshot.sessions = [0, 1, 2].map((i) => ({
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
    events: ['결정한 내용', '결과'].map((text, n) => ({
      id: n ? 'final-1' : 'saved',
      kind: 'assistant' as const,
      phase: 'final' as const,
      text,
      at: now - 60_000 * (2 - n),
      sourceRef: 'fixture',
    })),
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
        Object.assign(s.preferences, p);
        s.version++;
        return structuredClone(s);
      },
      snapshot: async () => structuredClone(s),
      patch: async (id: string, p: any) => {
        Object.assign(
          s.sessions.find((x: any) => x.id === id)!,
          p,
        );
        s.version++;
        return structuredClone(s);
      },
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
const ask = (page: Page, id: string, bookmark?: { eventId: string; at: number }) =>
  page.evaluate(([id, bookmark]) => (window as any).ask(id, bookmark), [id, bookmark] as const);
const receipts = (page: Page) => page.evaluate(() => (window as any).receipts as unknown[]);
const card = (page: Page) => page.getByRole('complementary', { name: '동료의 업무 카드' });
const read = [['read', ['final-1']]];
const notice = (page: Page) => page.locator('.asked-notice');
const openIt = (page: Page) => notice(page).getByRole('button', { name: '열기', exact: true });
/** A memo typed in run-0's card and not saved. */
async function writing(page: Page) {
  await page.locator('.office-pet[data-session-id="run-0"]').click();
  await card(page).getByRole('tab', { name: '기억 메모' }).click();
  const memo = card(page).locator('#notes');
  await memo.fill('아직 저장 안 한 메모');
  return memo;
}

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

test('With a memo half written the colleague is only offered; nothing opens by itself', async ({
  page,
}) => {
  await open(page);
  const memo = await writing(page);
  await ask(page, 'run-1');
  await expect(notice(page)).toContainText(
    '여기서 하던 일이 있어서 〈동료 1〉 카드는 아직 열지 않았어요',
  );
  // The caret stays in what is being written.
  await expect(memo).toBeFocused();
  await expect(memo).toHaveValue('아직 저장 안 한 메모');
  // Saved, and the card closed: still only offered, for as long as the person takes.
  await card(page).getByRole('button', { name: '메모 저장' }).click();
  await expect(page.locator('[data-unsaved]')).toHaveCount(0);
  await card(page).getByRole('button', { name: '업무 카드 닫기' }).click();
  await expect(card(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(card(page)).toHaveCount(0);
  expect(await receipts(page)).toEqual([]);
  await openIt(page).click();
  await expect(card(page)).toContainText('동료 1');
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => receipts(page)).toEqual(read);
});

test('Going anywhere else takes the offer away, and the person gets where they went', async ({
  page,
}) => {
  await open(page);
  await writing(page);
  await ask(page, 'run-1');
  await expect(notice(page)).toBeVisible();
  await page.locator('.office-pet[data-session-id="run-2"]').click();
  await expect(card(page)).toContainText('동료 2');
  await expect(notice(page)).toHaveCount(0);
  await writing(page);
  await ask(page, 'run-1');
  await expect(notice(page)).toBeVisible();
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await expect(page.getByRole('tablist', { name: '설정 분류' })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page.getByRole('tablist', { name: '설정 분류' })).toBeVisible();
  // To the lounge or a project, in the office itself.
  for (const place of ['대기 라운지', 'team-a']) {
    await page.locator('.source-list .source-item').first().click();
    await writing(page);
    await ask(page, 'run-1');
    await expect(notice(page)).toBeVisible();
    await page.locator('.source-list').getByRole('button', { name: place }).click();
    await expect(notice(page)).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
  }
});

test('A newer one asked for takes its place; opened at once, at its bookmark; or dismissed', async ({
  page,
}) => {
  await open(page);
  await writing(page);
  await ask(page, 'run-1');
  await ask(page, 'run-2', { eventId: 'saved', at: Date.now() });
  await expect(notice(page)).toHaveCount(1);
  await expect(notice(page)).toContainText('〈동료 2〉');
  // The person's own choice, as in the list: what was typed does not hold it back.
  await openIt(page).click();
  await expect(card(page)).toContainText('동료 2');
  await expect(card(page).locator('.is-focused')).toContainText('결정한 내용');
  const memo = await writing(page);
  await ask(page, 'run-1');
  await notice(page).getByRole('button', { name: '알림 닫기' }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(memo).toHaveValue('아직 저장 안 한 메모');
});

test('Over a dialog the offer can be read, and pressed once the dialog is closed', async ({
  page,
}) => {
  await open(page);
  await page.locator('.office-pet[data-session-id="run-0"]').click();
  await card(page).getByRole('button', { name: '인수인계 꾸리기' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('textbox').fill('고쳐 쓴 인수인계');
  await ask(page, 'run-1');
  await expect(notice(page)).toBeVisible();
  // Nothing lies over it.
  expect(
    await notice(page).evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    }),
  ).toBe(true);
  await expect(openIt(page)).toHaveCount(0);
  await expect(form.getByRole('textbox')).toHaveValue('고쳐 쓴 인수인계');
  await form.getByRole('button', { name: '닫기' }).first().click();
  await expect(card(page)).toContainText('동료 0');
  expect(await receipts(page)).toEqual([]);
  await openIt(page).click();
  await expect(card(page)).toContainText('동료 1');
});

test('With the screen content hidden the offer names nobody, and still opens', async ({ page }) => {
  await open(page);
  await writing(page);
  await ask(page, 'run-1');
  await page.getByRole('button', { name: '화면 내용 숨기기' }).click();
  await expect(notice(page)).toContainText('다른 동료의 카드는 아직 열지 않았어요');
  await expect(notice(page)).not.toContainText('동료 1');
  await openIt(page).click();
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).selected.at(-1))).toBe('run-1');
});

test('A form opened and left as it was does not make anyone wait', async ({ page }) => {
  await open(page);
  await page.locator('.office-pet[data-session-id="run-0"]').click();
  await page.getByRole('button', { name: '카드 메뉴' }).click();
  await page.getByRole('menuitem', { name: '구역', exact: true }).click();
  await expect(page.locator('.zone-editor')).toBeVisible();
  await ask(page, 'run-1');
  await expect(card(page)).toContainText('동료 1');
});

test('Asked for the colleague whose card is open already, nothing has to wait', async ({
  page,
}) => {
  await open(page);
  const memo = await writing(page);
  await ask(page, 'run-0');
  await page.waitForTimeout(300);
  await expect(notice(page)).toHaveCount(0);
  await expect(memo).toHaveValue('아직 저장 안 한 메모');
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
