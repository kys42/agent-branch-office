import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { Preferences } from '../../src/shared/types';

test.use({ storageState: { cookies: [], origins: [] } });

async function office(page: Page, previous: Partial<Preferences> = {}) {
  const state = demoSnapshot();
  state.preferences = { ...state.preferences, locale: 'ko', ...previous };
  const requests: string[] = [];
  const changes: Array<Partial<Preferences>> = [];
  await page.route('**/api/rpc', async (route) => {
    const { method, args } = route.request().postDataJSON();
    requests.push(method);
    if (method === 'preferences') {
      changes.push(args[0]);
      Object.assign(state.preferences, args[0]);
      state.version++;
    }
    if (method === 'quotas')
      return route.fulfill({
        json: {
          result: [
            {
              provider: 'codex',
              state: 'ok',
              source: 'fixture',
              message: '',
              checkedAt: Date.now(),
              windows: [{ key: '5h', label: '5시간', usedPercent: 38, resetsAt: null }],
            },
          ],
        },
      });
    return route.fulfill({ json: { result: state } });
  });
  return { reads: () => requests.filter((x) => x === 'quotas').length, changes, requests };
}

test('First run, skipping, opening Usage and pausing collection never grant access; choice and withdrawal work', async ({
  page,
}) => {
  const { reads, changes } = await office(page);
  await page.goto('/?lang=ko');
  const guide = page.getByRole('dialog', { name: '사무실 사용 가이드' });
  await expect(guide).toContainText('SQLite');
  await expect(guide).toContainText('계정 한도는 설정');
  await expect(guide).toContainText('GitHub');
  expect(reads()).toBe(0);
  await guide.getByRole('button', { name: '직접 둘러볼게요' }).click();
  const open = page.getByRole('button', { name: '사용량 열기', exact: true });
  await open.click();
  const panel = page.locator('.usage-dock');
  await expect(panel).toContainText('계정 한도 조회가 꺼져 있어요');
  expect(reads()).toBe(0);
  await panel.getByRole('button', { name: '한도 조회 설정 열기' }).click();
  const setting = page.getByRole('switch', { name: '계정 한도 자동 조회' });
  await expect(setting).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-guide-section="privacy"]')).toContainText('Anthropic API');
  await page.getByRole('switch', { name: '수집 일시정지' }).click();
  await expect.poll(() => changes.length).toBe(1);
  expect(changes[0]).toEqual({ paused: true });
  expect(reads()).toBe(0);
  await setting.click();
  await expect(setting).toHaveAttribute('aria-checked', 'true');
  await expect.poll(reads).toBe(1);
  await open.click();
  await expect(panel).toContainText('62% 남음');
  await panel.getByRole('button', { name: '사용량 닫기' }).click();
  await setting.click();
  await expect(setting).toHaveAttribute('aria-checked', 'false');
  const count = reads();
  await open.click();
  await expect(panel).not.toContainText('62%');
  await expect(panel).toContainText('계정 한도 조회가 꺼져');
  await page.reload();
  await expect(page.locator('.office-pet').first()).toBeVisible();
  expect(reads()).toBe(count);
  expect(changes.map((x) => x.accountQuotaLookup)).toEqual([undefined, true, false]);
});

test('A previous tour and a stored pause are not permission; no outgoing lookup in a demo', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('office:onboarding:v1:live', 'seen'));
  const { reads, requests } = await office(page, { paused: true });
  await page.goto('/?lang=ko');
  await expect(page.locator('.office-pet').first()).toBeVisible();
  await expect(page.locator('.office-guide')).toHaveCount(0);
  expect(reads()).toBe(0);
  await page.goto('/?demo&lang=ko');
  await page.getByRole('button', { name: '사무실 사용 가이드', exact: true }).click();
  const guide = page.locator('.office-guide');
  await guide.getByRole('button', { name: '처음 둘러보기' }).click();
  await expect(guide).toContainText('실제 로컬 세션을 읽지 않아요');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '사용량 열기' }).click();
  await expect(page.locator('.usage-dock')).toContainText('실제 계정을 조회하지 않아요');
  expect(reads()).toBe(0);
  expect(requests).not.toContain('preferences');
});
