import { test, expect, type Page } from '@playwright/test';
import { demoSnapshot } from '../../src/lib/demo';
import type { SearchHit, Session, Snapshot } from '../../src/shared/types';
import './korean';

const Q = '운영 모니터링';
const SHOTS = process.env.SEARCH_SHOTS;

/** Many weaker matches that need the person or are newer, one old session with the title. */
function fixture() {
  const s = demoSnapshot();
  const now = Date.now();
  const plain = (id: string, over: Partial<Session>): Session => ({
    ...s.sessions[0],
    id,
    nativeId: id,
    alias: '',
    actor: undefined,
    resident: undefined,
    relation: undefined,
    workspace: undefined,
    area: undefined,
    pinned: false,
    notes: '',
    ...over,
  });
  const weak = Array.from({ length: 24 }, (_, i) =>
    plain(`weak-${i}`, {
      title: `화면 정리 ${i}`,
      project: Q,
      status: 'call',
      updatedAt: now - i * 1000,
    }),
  );
  const titled = plain('titled', {
    title: `푸드샷 ${Q} 화면`,
    project: 'foodshot',
    status: 'leave',
    updatedAt: now - 20 * 3600_000,
  });
  const behind = plain('behind', {
    title: `${Q} 서버 이전`,
    alias: '네모',
    project: 'foodshot',
    status: 'leave',
    updatedAt: now - 21 * 3600_000,
  });
  s.sessions = [...weak, titled, behind];
  s.notices = [];
  // Only the server's record search knows this one: archived long ago.
  const archived = plain('archived', {
    title: `예전 ${Q}`,
    project: 'old',
    status: 'leave',
    archived: true,
    zone: 'archive',
    updatedAt: now - 90 * 86400_000,
  });
  const hits: SearchHit[] = [
    { session: archived, snippet: archived.title, eventId: null },
    ...weak.slice(0, 12).map((session, i) => ({
      session,
      snippet: `${'앞에서 한 이야기 '.repeat(8)}**${Q}** 결과를 봤어요 ${i}`,
      eventId: `e${i}`,
    })),
  ];
  return { snapshot: s, hits };
}

async function open(page: Page, url: string, { snapshot, hits }: ReturnType<typeof fixture>) {
  await page.addInitScript(
    ({ s, found }: { s: Snapshot; found: SearchHit[] }) => {
      const w = window as any;
      w.fixture = s;
      w.chosen = [];
      w.office = {
        snapshot: async () => structuredClone(w.fixture),
        detail: async (id: string) =>
          structuredClone(
            [...w.fixture.sessions, ...found.map((h) => h.session)].find((x: any) => x.id === id),
          ),
        visit: async () => structuredClone(w.fixture),
        artifacts: async () => [],
        search: async () => structuredClone(found),
        subscribe: () => () => {},
        notices: async () => structuredClone(w.fixture),
        quickSwitch: {
          open: async () => {},
          close: async () => {},
          select: async (id: string) => void w.chosen.push(id),
          command: async () => {},
          context: async () => ({ mode: 'row', tiny: false, termManager: false }),
          status: async () => ({ enabled: true, keys: '', registered: true, failed: false }),
          onOpen: () => () => {},
        },
      };
    },
    { s: snapshot, found: hits },
  );
  await page.goto(url);
}

for (const variant of ['office', 'switch'] as const)
  test(`A title match comes first and is marked (${variant})`, async ({ page }) => {
    await open(page, variant === 'office' ? '/' : '/#switch', fixture());
    if (variant === 'office')
      await page.getByRole('button', { name: /동료, 기록, 명령 찾기/ }).click();
    const dialog = page.getByRole('dialog', {
      name: variant === 'office' ? '명령 팔레트' : '빠른 세션 전환',
    });
    await dialog.getByRole('combobox').fill(Q);
    const people = dialog.getByRole('group', { name: '동료' }).getByRole('option');
    // The title hidden behind an alias starts with the words: shown, so the reason is seen.
    await expect(people.nth(0)).toContainText('네모');
    await expect(people.nth(0).locator('small mark')).toHaveText(Q);
    await expect(people.nth(1)).toContainText(`푸드샷 ${Q} 화면`);
    await expect(people.nth(1).locator('b mark')).toHaveText(Q);
    // Known to the record search only, still with the titles: above projects and records.
    await expect(people.nth(2)).toContainText(`예전 ${Q}`);
    await expect(people.nth(3)).toContainText('화면 정리 0');
    await expect(people.nth(3).locator('small mark')).toHaveText(Q);
    const record = dialog.getByRole('group', { name: '기록에서 찾기' }).getByRole('option').first();
    const mark = record.locator('small mark');
    await expect(mark).toHaveText(Q);
    // In sight, not past the end of the one-line snippet.
    const [line, at] = [await record.locator('small').boundingBox(), await mark.boundingBox()];
    expect(at!.x + at!.width).toBeLessThanOrEqual(line!.x + line!.width);
    if (SHOTS)
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${SHOTS}/search-ranking-${variant}-${colorScheme}.png` });
      }
    // Words apart still match, each marked.
    await dialog.getByRole('combobox').fill('모니터링 푸드샷');
    await expect(people.first()).toContainText(`푸드샷 ${Q} 화면`);
    await expect(people.first().locator('b mark')).toHaveText(['푸드샷', '모니터링']);
  });

test('Hidden content is neither found by name nor marked', async ({ page }) => {
  const f = fixture();
  f.snapshot.preferences.privacy = true;
  await open(page, '/', f);
  await page.getByRole('button', { name: /동료, 기록, 명령 찾기/ }).click();
  const dialog = page.getByRole('dialog', { name: '명령 팔레트' });
  await dialog.getByRole('combobox').fill(Q);
  await expect(dialog.getByRole('group', { name: '동료' })).toHaveCount(0);
  await dialog.getByRole('combobox').fill('claude');
  await page.waitForTimeout(300);
  await expect(dialog.locator('mark')).toHaveCount(0);
  await expect(dialog).not.toContainText(Q);
});

test('The office list and the memory drawer put the title first and mark it', async ({ page }) => {
  await open(page, '/', fixture());
  const box = page.getByRole('textbox', { name: '동료 이름 검색' });
  await box.fill(`푸드샷 ${Q}`);
  await expect(page.locator('.session-row')).toHaveCount(1);
  await box.fill(Q);
  const rows = page.locator('.session-row');
  await expect(rows.nth(0)).toContainText('네모');
  await expect(rows.nth(0).locator('.session-meta mark')).toHaveText(Q);
  await expect(rows.nth(1).locator('strong mark')).toHaveText(Q);
  await page.getByRole('button', { name: '기억 서랍', exact: true }).click();
  await page.locator('.memory-search input').fill(Q);
  const cards = page.locator('.memory-card');
  await expect(cards.first().locator('h3 mark')).toHaveText(Q);
  await expect(cards.nth(1).locator('p mark')).toHaveText(Q);
  await expect(page.getByText('제목 일치 먼저 · 최근 활동순')).toBeVisible();
});
