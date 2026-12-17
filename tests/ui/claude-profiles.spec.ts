import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { Snapshot } from '../../src/shared/types';

/*
 * Claude profiles (extra Claude config folders of custom Claude launchers): the settings section
 * that offers found folders and launchers, and the badge on a profile's sessions. The desktop
 * bridge is a stub: discovery answers with synthetic names, preferences save like the service.
 */

const ROOT = '/Users/someone/.claude-h100';

async function office(page: Page, edit?: (s: Snapshot) => void) {
  const s = demoSnapshot();
  s.preferences.locale = 'ko';
  edit?.(s);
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
      claudeProfileCandidates: async () => ({
        folders: [
          {
            root: '/Users/someone/.claude-h100',
            name: '.claude-h100',
            id: 'h100',
            label: 'H100',
            command: 'claude-h100',
          },
          {
            root: '/Users/someone/.claude-local',
            name: '.claude-local',
            id: 'local',
            label: 'LOCAL',
          },
        ],
        launchers: [
          { name: 'claude-glm', path: '/Users/someone/.local/bin/claude-glm' },
          { name: 'claude-h100', path: '/Users/someone/.local/bin/claude-h100' },
        ],
      }),
      terminals: async (ids: string[]) =>
        Object.fromEntries(ids.map((id) => [id, { kind: 'tmux', status: 'idle', canSend: true }])),
      settings: { open: async () => {}, onOpen: () => () => {} },
    };
  }, s);
}

test('Settings › 연결 offers found Claude folders and adds one with its launcher', async ({
  page,
}, info) => {
  await office(page);
  await page.goto('/?lang=ko');
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await page.getByRole('tablist', { name: '설정 분류' }).getByRole('tab', { name: '연결' }).click();
  const section = page.locator('[data-guide-section="profiles"]');
  await expect(section.getByRole('heading', { name: 'Claude 프로필' })).toBeVisible();
  await expect(section.getByText('아직 프로필이 없어요')).toBeVisible();
  // Offered, not added: two folders (one with a launcher of its name) and the launchers found.
  const offers = section.locator('.claude-profile-offer-list li');
  await expect(offers).toHaveCount(2);
  await expect(offers.first()).toContainText('claude-h100로 실행');
  await expect(section.locator('.claude-profile-launchers')).toContainText('claude-glm');
  expect(await page.evaluate(() => (window as any).saved)).toEqual([]);

  await section.getByRole('button', { name: '추가 · .claude-h100' }).click();
  expect(await page.evaluate(() => (window as any).saved.at(-1))).toEqual({
    claudeProfiles: [{ id: 'h100', label: 'H100', root: ROOT, command: 'claude-h100' }],
  });
  const card = section.locator('.claude-profile[data-profile="h100"]');
  await expect(card.locator('.profile-badge')).toHaveText('H100');
  await expect(card.getByLabel('H100 실행 명령')).toHaveValue('claude-h100');
  // Added folders are no longer offered.
  await expect(offers).toHaveCount(1);
  await section.screenshot({ path: info.outputPath('claude-profiles-settings.png') });

  // The badge, then the launch command, edited in place.
  await card.getByLabel('H100 배지').fill('GPU');
  await card.getByLabel('H100 배지').press('Enter');
  expect(await page.evaluate(() => (window as any).saved.at(-1).claudeProfiles[0].label)).toBe(
    'GPU',
  );
  const command = section
    .locator('.claude-profile[data-profile="h100"]')
    .getByLabel('GPU 실행 명령');
  await command.fill('');
  await command.press('Enter');
  expect(await page.evaluate(() => (window as any).saved.at(-1).claudeProfiles[0])).toEqual({
    id: 'h100',
    label: 'GPU',
    root: ROOT,
  });

  // A folder typed in, checked first.
  const manual = section.getByLabel('설정 폴더(절대 경로)');
  await manual.fill('relative/path');
  await section.getByRole('button', { name: '폴더 직접 추가' }).click();
  await expect(section.getByRole('alert')).toHaveText('폴더의 절대 경로를 입력해주세요.');
  await manual.fill('/Users/someone/.claude-glm');
  await section.getByRole('button', { name: '폴더 직접 추가' }).click();
  expect(
    await page.evaluate(() => (window as any).saved.at(-1).claudeProfiles.map((p: any) => p.id)),
  ).toEqual(['h100', 'glm']);
  // Launches through the launcher of the same name, found by discovery.
  expect(await page.evaluate(() => (window as any).saved.at(-1).claudeProfiles[1].command)).toBe(
    'claude-glm',
  );

  // Turning a profile off and the badges off are settings too.
  await section.getByRole('switch', { name: 'GPU 읽기' }).click();
  expect(await page.evaluate(() => (window as any).saved.at(-1).claudeProfiles[0].enabled)).toBe(
    false,
  );
  await section.getByRole('switch', { name: '프로필 배지 보이기' }).click();
  expect(await page.evaluate(() => (window as any).saved.at(-1))).toEqual({
    claudeProfileBadge: false,
  });
});

test('A profile session shows its badge on its desk, in its card and in lists', async ({
  page,
}, info) => {
  let name = '';
  await office(page, (s) => {
    const claude = s.sessions.find((x) => x.provider === 'claude' && !x.parentId)!;
    claude.profile = 'h100';
    name = claude.alias || claude.title;
    s.preferences.claudeProfiles = [
      { id: 'h100', label: 'H100', root: ROOT, command: 'claude-h100' },
    ];
  });
  await page.goto('/?lang=ko');
  const desk = page.locator('.desk-name', { hasText: name }).first();
  await expect(desk.locator('.profile-badge')).toHaveText('H100');
  await expect(desk.locator('.profile-badge')).toHaveAttribute('title', 'Claude 프로필 H100');
  // Only that session: other desks carry none.
  await expect(page.locator('.desk-name .profile-badge')).toHaveCount(1);
  await desk.scrollIntoViewIfNeeded();
  await page
    .locator('.desk-name', { hasText: name })
    .first()
    .screenshot({
      path: info.outputPath('claude-profiles-desk.png'),
    });

  await desk.click();
  const aside = page.getByRole('complementary', { name: '동료의 업무 카드' });
  await expect(aside.locator('.card-status .profile-badge')).toHaveText('H100');
  await page.screenshot({ path: info.outputPath('claude-profiles-card.png'), fullPage: false });

  // The dock's desk row names it too.
  await page.goto('/?lang=ko#mini=row');
  await expect(
    page.locator('.desk-name', { hasText: name }).first().locator('.profile-badge'),
  ).toHaveText('H100');
  await page.goto('/?lang=ko');
  await expect(page.locator('.desk-name .profile-badge')).toHaveCount(1);
  // Badges off: gone everywhere.
  await page.evaluate(() => (window as any).office.preferences({ claudeProfileBadge: false }));
  await expect(page.locator('.profile-badge')).toHaveCount(0);
  // Back on, but screen content hidden: a profile's name may say whose account it is.
  await page.evaluate(() =>
    (window as any).office.preferences({ claudeProfileBadge: true, privacy: true }),
  );
  await expect(page.locator('.profile-badge')).toHaveCount(0);
});
