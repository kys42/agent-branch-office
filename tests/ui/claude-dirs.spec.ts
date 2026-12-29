import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

/*
 * Extra Claude config folders (Settings › 연결): a folder list, one added by its path. The
 * desktop bridge is a stub that saves preferences like the service; no real folder is read.
 */

async function office(page: Page) {
  const s = demoSnapshot();
  s.preferences.locale = 'ko';
  await page.addInitScript((s) => {
    const w = window as any;
    w.saved = [];
    w.listeners = new Set();
    w.office = {
      snapshot: async () => structuredClone(s),
      subscribe: (cb: any) => {
        w.listeners.add(cb);
        return () => w.listeners.delete(cb);
      },
      artifacts: async () => [],
      visit: async () => structuredClone(s),
      detail: async (id: string) => structuredClone(s.sessions.find((x: any) => x.id === id)),
      preferences: async (p: any) => {
        w.saved.push(p);
        s.preferences = { ...s.preferences, ...p };
        s.version += 1;
        for (const cb of w.listeners) cb(structuredClone(s));
        return structuredClone(s);
      },
      settings: { open: async () => {}, onOpen: () => () => {} },
    };
  }, s);
}

test('Settings › 연결 lists extra Claude folders: added by path, removed, hidden when private', async ({
  page,
}, info) => {
  await office(page);
  await page.goto('/?lang=ko');
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await page.getByRole('tablist', { name: '설정 분류' }).getByRole('tab', { name: '연결' }).click();
  const box = page.locator('.claude-dirs');
  await expect(box.getByRole('heading', { name: '추가로 읽을 Claude 설정 폴더' })).toBeVisible();
  await expect(box.getByText('없음: 기본 Claude 폴더만 읽어요.')).toBeVisible();

  const input = box.getByLabel('폴더(절대 경로)');
  await input.fill('relative/path');
  await box.getByRole('button', { name: '폴더 추가' }).click();
  await expect(box.getByRole('alert')).toHaveText('폴더의 절대 경로를 넣어 주세요.');
  expect(await page.evaluate(() => (window as any).saved)).toEqual([]);

  await input.fill('/data/claude-work/./');
  // Typed and not added yet: a colleague asked for from outside waits (src/lib/unfinished.ts).
  await expect(page.locator('[data-unsaved]')).toHaveCount(1);
  await box.getByRole('button', { name: '폴더 추가' }).click();
  await expect(page.locator('[data-unsaved]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).saved.at(-1))).toEqual({
    claudeExtraDirs: ['/data/claude-work'],
  });
  await expect(input).toHaveValue('');
  await expect(box.locator('li code')).toHaveText('/data/claude-work');
  // A folder inside one already listed is said, not saved.
  await input.fill('/data/claude-work/inner');
  await box.getByRole('button', { name: '폴더 추가' }).click();
  await expect(box.getByRole('alert')).toBeVisible();
  await input.fill('');
  await box.screenshot({ path: info.outputPath('claude-dirs-settings.png') });

  await box.getByRole('button', { name: '/data/claude-work 그만 읽기' }).click();
  expect(await page.evaluate(() => (window as any).saved.at(-1))).toEqual({ claudeExtraDirs: [] });
  await expect(box.locator('li')).toHaveCount(0);

  // Screen content hidden: the folder's path is not shown.
  await page.evaluate(() =>
    (window as any).office.preferences({
      claudeExtraDirs: ['/data/claude-work'],
      privacy: true,
    }),
  );
  await expect(box.locator('li code')).not.toHaveText('/data/claude-work');
});
