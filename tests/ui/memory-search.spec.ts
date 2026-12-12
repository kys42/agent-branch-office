import { test, expect } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import { searchMemory } from '../../src/shared/memory-search';

test('The drawer asks for matches before both caps and never reports an error as zero hits', async ({
  page,
}) => {
  const snapshot = demoSnapshot();
  const records = Array.from({ length: 56 }, (_, i) => ({
    ...snapshot.sessions[1],
    id: 'sample:' + i,
    title: '공통단어 ' + i,
    alias: '',
    notes: i === 55 ? '마지막 메모' : '',
    updatedAt: Date.now() - i * 1000,
  }));
  await page.route('**/api/rpc', async (route) => {
    const { method, args } = route.request().postDataJSON();
    if (method === 'searchPage') {
      if (args[0].query === '오류예제') return route.fulfill({ json: { error: '조회 실패 예제' } });
      return route.fulfill({ json: { result: searchMemory(records, args[0]) } });
    }
    return route.fulfill({ json: { result: method === 'quotas' ? [] : snapshot } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '기억 서랍', exact: true }).click();
  const header = page.locator('.memory-page .results-header');
  const cards = page.locator('.memory-card');
  const toggle = page.getByRole('button', { name: '메모 있는 기록' });
  await expect(header).toContainText('최근 40개 표시');
  await expect(cards).toHaveCount(40);
  await page.getByLabel('기록 검색').fill('공통단어');
  await expect(header).toContainText('최근 50개 표시');
  await expect(cards).toHaveCount(50);
  await toggle.click();
  await expect(header).toContainText('1개의 기억');
  await expect(cards.locator('h3')).toHaveText('공통단어 55');
  const tools = page.locator('.memory-controls');
  await tools.getByText('Claude Code', { exact: true }).click();
  await expect(header).toContainText('0개의 기억');
  await expect(cards).toHaveCount(0);
  await tools.getByText('Codex', { exact: true }).click();
  await expect(cards).toHaveCount(1);
  await page.getByLabel('기록 검색').clear();
  await expect(cards).toContainText('메모 있음');
  await page.getByLabel('기록 검색').fill('오류예제');
  await expect(page.locator('.memory-page .inline-error')).toHaveText('조회 실패 예제');
  await expect(header).not.toContainText('0개의 기억');
  await expect(page.locator('.memory-page .empty-state')).toHaveCount(0);
  await expect(cards).toHaveCount(0);
});
