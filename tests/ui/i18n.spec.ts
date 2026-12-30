import { test, expect, type Page } from '@playwright/test';
import { goPage, pane, unfold } from './settings-office';
// The other specs pin Korean; these cover the English default and switching languages.
const hangul = /[가-힣]/;
const visibleText = (page: Page) => page.locator('body').innerText();

test.describe('English system', () => {
  test.use({ locale: 'en-US' });

  test('opens in English and switches to Korean from Settings', async ({ page }) => {
    await page.goto('/?demo');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('complementary', { name: 'Teammate list' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Coco, / })).toBeVisible();
    await expect(page).toHaveTitle(/Agent Branch Office/);
    expect(await visibleText(page)).not.toMatch(hangul);

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    expect((await visibleText(page)).replace('한국어', '')).not.toMatch(hangul);
    // Every menu's page follows the language too (#578).
    for (const menu of [
      'brief',
      'notifications',
      'chat',
      'views/office',
      'look',
      'rules',
      'data',
      'privacy',
    ]) {
      await goPage(page, menu);
      await unfold(page);
      expect(
        await pane(page).evaluate((el) =>
          [...el.children]
            .filter((x) => !x.querySelector('.mode-preview'))
            .map((x) => x.textContent)
            .join(' '),
        ),
      ).not.toMatch(hangul);
    }
    await goPage(page, 'character');
    await page.getByRole('button', { name: 'Customize Claude character' }).click();
    const editor = page.getByRole('dialog', { name: 'Claude default character' });
    await expect(editor).toBeVisible();
    expect(await editor.innerText()).not.toMatch(hangul);
    await editor.getByRole('button', { name: 'Character Mallow', exact: true }).click();
    await editor.getByRole('button', { name: 'Save this look' }).click();
    await goPage(page, 'app');
    const language = page.getByRole('combobox', { name: 'Language' });
    await expect(language).toHaveValue('auto');
    await language.selectOption('ko');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
    await expect(page.getByRole('combobox', { name: '언어' })).toHaveValue('ko');
    await goPage(page, 'character');
    await expect(page.getByRole('button', { name: 'Claude 캐릭터 꾸미기' })).toContainText('말랑');

    // Demo teammates follow the language without losing the saved preference.
    await page.getByRole('button', { name: '우리 사무실' }).click();
    await expect(page.getByRole('button', { name: /^코코, / })).toBeVisible();
    await expect(page.getByRole('complementary', { name: '동료 목록' })).toBeVisible();
    await page.getByRole('button', { name: '설정', exact: true }).click();
    // The page comes back to the menu last open.
    await expect(page.locator('.settings-page')).toHaveAttribute('data-page', 'character');
    await goPage(page, 'app');
    await page.getByRole('combobox', { name: '언어' }).selectOption('en');
    await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('en');
  });

  test('?lang=ko pins Korean for previews', async ({ page }) => {
    await page.goto('/?demo&lang=ko');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
    await expect(page.getByRole('button', { name: /^코코, / })).toBeVisible();
  });

  test('English work card, teammate list and command palette', async ({ page }) => {
    await page.goto('/?demo');
    await page.getByRole('button', { name: /^Coco, / }).click();
    const card = page.getByRole('complementary', { name: "Teammate's work card" });
    await expect(card).toBeVisible();
    expect(await card.innerText()).not.toMatch(hangul);
    await page.keyboard.press('Escape');

    const roster = page.getByRole('complementary', { name: 'Teammate list' });
    await expect(roster).toBeVisible();
    expect(await roster.innerText()).not.toMatch(hangul);

    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog');
    await expect(palette).toBeVisible();
    expect(await palette.innerText()).not.toMatch(hangul);
  });
});

test.describe('Korean system', () => {
  test.use({ locale: 'ko-KR' });

  test('follows the system language', async ({ page }) => {
    await page.goto('/?demo');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
    await expect(page.getByRole('button', { name: /^코코, / })).toBeVisible();
  });
});

test.describe('Unsupported system language', () => {
  test.use({ locale: 'ja-JP' });

  test('falls back to English', async ({ page }) => {
    await page.goto('/?demo');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('button', { name: /^Coco, / })).toBeVisible();
  });
});
