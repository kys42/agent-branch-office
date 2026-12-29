import { expect, test } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import { officeSettings } from './settings-office';

test('open the release, skip it across restarts, then see the next version', async ({ page }) => {
  await page.addInitScript((snapshot) => {
    (window as any).office = {
      snapshot: async () => structuredClone(snapshot),
      subscribe: () => () => {},
      startupRelease: async () => {
        const version = localStorage.getItem('fixture:latest') || '0.2.0';
        return {
          version,
          url: 'https://github.com/kys42/agent-branch-office/releases/tag/v' + version,
        };
      },
      openLink: async (url: string) => sessionStorage.setItem('fixture:opened', url),
    };
  }, demoSnapshot());
  await page.goto('/');
  const banner = page.locator('.release-banner');
  await expect(banner).toContainText('0.2.0');
  await banner.getByRole('button', { name: '새 버전 보기' }).click();
  expect(await page.evaluate(() => sessionStorage.getItem('fixture:opened'))).toBe(
    'https://github.com/kys42/agent-branch-office/releases/tag/v0.2.0',
  );
  await banner.getByRole('button', { name: '이 버전 건너뛰기' }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.toolbar')).toBeVisible();
  await expect(banner).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('fixture:latest', '0.3.0'));
  await page.reload();
  await expect(banner).toContainText('0.3.0');
});

test('with the update check off nothing is asked; turning it on in Settings checks once', async ({
  page,
}) => {
  const snapshot = demoSnapshot();
  snapshot.preferences = { ...snapshot.preferences, startupUpdateCheck: false };
  await page.addInitScript((s) => {
    const w = window as any;
    w.fixture = s;
    w.asked = 0;
    w.listeners = [];
    w.office = {
      snapshot: async () => structuredClone(w.fixture),
      subscribe: (cb: any) => {
        w.listeners.push(cb);
        return () => {};
      },
      preferences: async (p: any) => {
        w.fixture = {
          ...w.fixture,
          version: (w.fixture.version ?? 0) + 1,
          preferences: { ...w.fixture.preferences, ...p },
        };
        for (const cb of w.listeners) cb(structuredClone(w.fixture));
        return structuredClone(w.fixture);
      },
      startupRelease: async () => {
        w.asked++;
        return {
          version: '0.2.0',
          url: 'https://github.com/kys42/agent-branch-office/releases/tag/v0.2.0',
        };
      },
    };
  }, snapshot);
  await page.goto('/');
  await expect(page.locator('.toolbar')).toBeVisible();
  await officeSettings(page, 'app');
  const toggle = page.getByRole('switch', { name: '시작할 때 새 버전 확인' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.release-banner')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).asked)).toBe(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.release-banner')).toContainText('0.2.0');
  expect(await page.evaluate(() => (window as any).asked)).toBe(1);
  // Off again hides the notice already shown.
  await toggle.click();
  await expect(page.locator('.release-banner')).toHaveCount(0);
});

test('preview updates opt-in: check now answers per channel, and the notice asks again', async ({
  page,
}) => {
  const snapshot = demoSnapshot();
  await page.addInitScript((s) => {
    const w = window as any;
    w.fixture = s;
    w.asked = [];
    w.listeners = [];
    const answer = () =>
      w.fixture.preferences.updatePreviewChannel
        ? {
            version: '0.2.0-preview.1',
            url: 'https://github.com/kys42/agent-branch-office/releases/tag/v0.2.0-preview.1',
          }
        : null;
    w.office = {
      snapshot: async () => structuredClone(w.fixture),
      subscribe: (cb: any) => {
        w.listeners.push(cb);
        return () => {};
      },
      preferences: async (p: any) => {
        w.fixture = {
          ...w.fixture,
          version: (w.fixture.version ?? 0) + 1,
          preferences: { ...w.fixture.preferences, ...p },
        };
        for (const cb of w.listeners) cb(structuredClone(w.fixture));
        return structuredClone(w.fixture);
      },
      startupRelease: async () => {
        w.asked.push(!!w.fixture.preferences.updatePreviewChannel);
        const found = answer();
        // `holdStartup`: the new channel's answer is slow, so the old notice must not linger.
        if (w.holdStartup) await new Promise((done) => (w.releaseStartup = done));
        return found;
      },
      checkRelease: async () => {
        // Asked on the channel set now; `hold` keeps the answer on its way until `release()`.
        const found = answer();
        if (w.hold) await new Promise((done) => (w.release = done));
        if (w.unavailable) return { status: 'unavailable' };
        if (w.inconclusive) return { status: 'inconclusive' };
        return found ? { status: 'available', ...found } : { status: 'current' };
      },
      openLink: async (url: string) => sessionStorage.setItem('fixture:opened', url),
    };
  }, snapshot);
  await page.goto('/');
  await expect(page.locator('.toolbar')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).asked)).toEqual([false]);
  await expect(page.locator('.release-banner')).toHaveCount(0);

  await officeSettings(page, 'app');
  const preview = page.getByRole('switch', { name: '미리보기 업데이트도 받기' });
  await expect(preview).toHaveAttribute('aria-checked', 'false');
  const row = page.locator('.setting-row', { hasText: '업데이트 확인' });
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row).toContainText('최신 버전이에요.');

  await preview.click();
  await expect(preview).toHaveAttribute('aria-checked', 'true');
  // Switching the channel asks the startup check again, and its notice appears.
  await expect.poll(() => page.evaluate(() => (window as any).asked)).toEqual([false, true]);
  await expect(page.locator('.release-banner')).toContainText('0.2.0-preview.1');
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row).toContainText('0.2.0-preview.1 버전이 나왔어요.');
  await row.getByRole('button', { name: '새 버전 보기' }).click();
  expect(await page.evaluate(() => sessionStorage.getItem('fixture:opened'))).toBe(
    'https://github.com/kys42/agent-branch-office/releases/tag/v0.2.0-preview.1',
  );
  // An answer can still be checked again.
  await expect(row.getByRole('button', { name: '지금 확인' })).toBeEnabled();

  // Back to stable only: the preview notice goes away at once, before the stable answer
  // arrives, and so does the preview answer beside the button.
  await page.evaluate(() => ((window as any).holdStartup = true));
  await preview.click();
  await expect(page.locator('.release-banner')).toHaveCount(0);
  await expect(row).toContainText('새 버전이 있는지 지금 GitHub에 물어봐요.');
  await page.evaluate(() => {
    (window as any).holdStartup = false;
    (window as any).releaseStartup();
  });
  await expect(page.locator('.release-banner')).toHaveCount(0);

  // An answer for a channel switched away from while it was on its way is dropped.
  await page.evaluate(() => ((window as any).hold = true));
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row).toContainText('확인하는 중');
  await preview.click();
  await expect(preview).toHaveAttribute('aria-checked', 'true');
  await expect(row).toContainText('새 버전이 있는지 지금 GitHub에 물어봐요.');
  await page.evaluate(() => {
    (window as any).hold = false;
    (window as any).release();
  });
  await page.waitForTimeout(200);
  await expect(row).not.toContainText('최신 버전이에요.');
  await expect(row).toContainText('새 버전이 있는지 지금 GitHub에 물어봐요.');

  // Paged through the recent releases without a build for this computer: not "up to date".
  await page.evaluate(() => ((window as any).inconclusive = true));
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row).toContainText('최근 릴리스에서 이 컴퓨터용 설치 파일을 찾지 못했어요');
  await page.evaluate(() => ((window as any).inconclusive = false));

  // A build that cannot be checked never claims to be up to date.
  await page.evaluate(() => ((window as any).unavailable = true));
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row).toContainText('이 빌드에서는 업데이트를 확인할 수 없어요');
});
