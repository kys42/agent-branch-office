import { test, expect } from '@playwright/test';
import './korean';
test('보관 공간에서 즐겨찾기와 필터를 함께 사용한다', async ({ page }) => {
  await page.goto('/?demo');
  await page.getByRole('tab', { name: /보관 공간/ }).click();
  const favorite = page.locator('.archive-room').getByRole('button', { name: '즐겨찾기' });
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  const type = page.getByLabel('모든 유형');
  await type.selectOption('favorite');
  await expect(page.locator('.room-session')).toHaveCount(1);
  await type.selectOption('missing');
  await expect(page.locator('.room-session')).toHaveCount(0);
  await page.locator('.archive-tools').getByRole('button', { name: '초기화' }).click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
});
