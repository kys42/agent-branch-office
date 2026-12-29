import { expect, test } from '@playwright/test';
import './korean';
import { SETTING_IDS, routeKey, sectionTarget, settingRoute } from '../../src/shared/settings';
import { OLD_CONTROLS, OLD_SECTIONS } from '../settings-inventory';
import { goPage, openSettings, pane, setting, settingsOffice, unfold } from './settings-office';

// #578: nothing the settings could do before the home went missing. Every old control is looked
// for on its new page, by clicking there from the home, with every feature on.

// Every setting is offered on a Mac, whatever computer runs this.
test.use({
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140 Safari/537.36',
});

const ON = {
  builtinTerminal: true,
  sessionBrief: { enabled: true, noticeSeen: true, engine: 'claude' as const },
  zoneRules: [{ id: 'r1', name: '리서치', match: 'branch' as const, value: 'research/*' }],
  windowGlass: 20,
};

test('every control from before the home is on its new page', async ({ page }) => {
  test.setTimeout(90_000);
  await settingsOffice(page, { prefs: ON as never, phone: true, offices: true });
  await openSettings(page);
  const routes = [...new Set(SETTING_IDS.map((id) => routeKey(settingRoute(id))))];
  for (const route of routes) {
    await goPage(page, route);
    const ids = SETTING_IDS.filter((id) => routeKey(settingRoute(id)) === route);
    // Parts drawn once their bridge answers.
    for (const id of ids) await expect(setting(page, id), id).toBeAttached();
    await unfold(page);
    for (const { was, id, find } of OLD_CONTROLS.filter((c) => ids.includes(c.id)))
      await expect(setting(page, id).locator(find).first(), was).toBeVisible();
  }
});

test('every deep link from before lands on its part, focused and in view', async ({ page }) => {
  test.setTimeout(90_000);
  await settingsOffice(page, { prefs: ON as never, phone: true, offices: true });
  await openSettings(page);
  for (const [id, [route, at]] of Object.entries(OLD_SECTIONS)) {
    await page.evaluate((id) => (window as any).openAt(id), id);
    await expect(page.locator('.settings-page'), id).toHaveAttribute('data-page', route);
    const { setting: item, section } = sectionTarget(id as never);
    const part = item
      ? setting(page, item)
      : section
        ? pane(page).locator(`[data-guide-section="${section}"]`)
        : pane(page).locator('h1');
    await expect(part, `${id} → ${at}`).toBeFocused();
    await expect(part, `${id} → ${at}`).toBeInViewport();
  }
});

test('a link in the address opens its page, folded settings included', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page, 'mcp');
  await expect(setting(page, 'mcp')).toBeFocused();
  await expect(setting(page, 'mcp').locator('code').first()).toBeVisible();
});
