import { test, expect, type Page } from '@playwright/test';
import { demoSnapshot } from '../../src/lib/demo';
import { goPage, officeSettings, pane } from './settings-office';

// The settings in both frames, the big office's page and the settings window (`#settings`): the
// same pages, the same deep links, and what other windows change shows live. The home, the search
// and the layout are in settings-home.spec.ts.

/** A desktop-like office: preferences save, the desktop-only switches and the window API. */
async function desktop(page: Page) {
  const s = demoSnapshot();
  s.preferences.locale = 'ko';
  s.preferences.zoneRules = [{ id: 'r1', name: '리서치', match: 'branch', value: 'research/*' }];
  await page.addInitScript((s) => {
    const w = window as any;
    w.opened = [];
    w.desk = { send: true, answers: { questions: 'unset', permissions: 'unset' } };
    w.listeners = new Set();
    w.changed = (next: any) => {
      Object.assign(w.desk, next);
      for (const cb of w.listeners) cb();
    };
    w.office = {
      snapshot: async () => structuredClone(s),
      subscribe: () => () => {},
      artifacts: async () => [],
      visit: async () => structuredClone(s),
      detail: async (id: string) => structuredClone(s.sessions.find((x: any) => x.id === id)),
      preferences: async (p: any) => {
        (w.saved ??= []).push(p);
        s.preferences = { ...s.preferences, ...p };
        return structuredClone(s);
      },
      // Desktop-only settings, as the main process keeps them; `w.changed()` is its broadcast.
      terminalSend: async (enable?: boolean) =>
        enable === undefined ? w.desk.send : (w.desk.send = enable),
      answerSettings: async (patch?: Record<string, boolean>) => {
        for (const [k, on] of Object.entries(patch ?? {})) w.desk.answers[k] = on ? 'on' : 'off';
        return { ...w.desk.answers };
      },
      onDesktopSettings: (cb: () => void) => {
        w.listeners.add(cb);
        return () => w.listeners.delete(cb);
      },
      terminals: async (ids: string[]) =>
        Object.fromEntries(ids.map((id) => [id, { kind: 'tmux', status: 'idle', canSend: true }])),
      send: async () => ({ status: 'sent', message: 'Sent' }),
      inspectDraft: async () => null,
      settings: {
        open: async (section?: string) => void w.opened.push(section ?? null),
        onOpen: () => () => {},
      },
    };
  }, s);
}

test('guide shortcuts and the office gear open the matching page and part', async ({ page }) => {
  await desktop(page);
  await page.goto('/?lang=ko');
  const menu = page.getByRole('button', { name: '사무실 사용 가이드', exact: true });
  const at = page.locator('.settings-page');
  for (const [action, where, section] of [
    ['캐릭터 고르기', 'character', 'appearance'],
    ['사무실 설정하기', 'rules', 'office'],
    ['설정 열기', 'privacy', 'privacy'],
    ['답장 설정 보기', 'reply', 'answers'],
  ]) {
    await menu.click();
    await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click();
    await expect(at).toHaveAttribute('data-page', where);
    const target = page.locator(`[data-guide-section="${section}"]`);
    await expect(target).toBeInViewport();
    await expect(target).toBeFocused();
  }
  await page.getByRole('button', { name: '우리 사무실', exact: true }).click();
  await page.getByRole('button', { name: '사무실 설정 열기' }).click();
  await expect(at).toHaveAttribute('data-page', 'rules');
  await expect(page.locator('[data-guide-section="office"]')).toBeFocused();
});

test('the settings window opens at its home, at a section, and saves like every window', async ({
  page,
}) => {
  await desktop(page);
  await page.setViewportSize({ width: 640, height: 720 });
  await page.goto('/?lang=ko#settings');
  await expect(page.locator('.settings-window-bar')).toHaveText('설정');
  await expect(page).toHaveTitle('설정');
  // No office around it: only the settings.
  await expect(page.locator('.app')).toHaveCount(0);
  const at = page.locator('.settings-page');
  await expect(at).toHaveAttribute('data-page', 'home');
  await goPage(page, 'data');
  await page.getByLabel('도구별 수집할 세션 수').selectOption('300');
  await expect(page.getByLabel('도구별 수집할 세션 수')).toHaveValue('300');
  expect(await page.evaluate(() => (window as any).saved)).toEqual([{ maxSessions: 300 }]);
  // A section in the hash (what the desktop loads, or a later hash change) opens it.
  await page.evaluate(() => (location.hash = '#settings=office'));
  await expect(at).toHaveAttribute('data-page', 'rules');
  await expect(page.locator('[data-guide-section="office"]')).toBeFocused();
});

test('the palette opens the settings window on the desktop', async ({ page }) => {
  await desktop(page);
  await page.goto('/?lang=ko');
  await expect(page.locator('.office-pet').first()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await page.keyboard.type('설정 창');
  await palette.getByRole('option', { name: /설정 창 열기/ }).click();
  expect(await page.evaluate(() => (window as any).opened)).toEqual([null]);
});

test('desktop-only settings changed in another window reach the office and the settings', async ({
  page,
}) => {
  await desktop(page);
  await page.addInitScript(() => ((window as any).desk.send = false));
  await page.goto('/?lang=ko');
  // Off at first: the colleague's card offers no reply box.
  await page.locator('.roster .session-row').first().click();
  await expect(page.locator('.terminal-send-hint').first()).toBeVisible();
  await expect(page.locator('.terminal-send-chat')).toHaveCount(0);
  // The settings window turns it on: the reply box appears without reopening anything.
  await page.evaluate(() => (window as any).changed({ send: true }));
  await expect(page.locator('.terminal-send-chat textarea')).toBeVisible();
  // The settings page shows what was saved elsewhere, live.
  await officeSettings(page, 'reply');
  const send = page.getByRole('switch', { name: '터미널로 보내기' });
  const questions = page.getByRole('switch', { name: '질문·플랜에 답하기' });
  await expect(send).toHaveAttribute('aria-checked', 'true');
  await expect(questions).toHaveAttribute('aria-checked', 'false');
  await page.evaluate(() =>
    (window as any).changed({ send: false, answers: { questions: 'on', permissions: 'unset' } }),
  );
  await expect(send).toHaveAttribute('aria-checked', 'false');
  await expect(questions).toHaveAttribute('aria-checked', 'true');
  // A change missed meanwhile still shows when the window comes back into focus.
  await page.evaluate(() => {
    (window as any).desk.send = true;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(send).toHaveAttribute('aria-checked', 'true');
});

test('the settings window follows desktop-only changes and reduced motion live', async ({
  page,
}) => {
  await desktop(page);
  await page.goto('/?lang=ko#settings=reply');
  const send = page.getByRole('switch', { name: '터미널로 보내기' });
  await expect(send).toHaveAttribute('aria-checked', 'true');
  await page.evaluate(() => (window as any).changed({ send: false }));
  await expect(send).toHaveAttribute('aria-checked', 'false');
  const root = page.locator('.settings-window');
  await expect(root).not.toHaveClass(/reduce-motion/);
  await goPage(page, 'character');
  await page.getByRole('switch', { name: '움직임 줄이기' }).click();
  await expect(root).toHaveClass(/reduce-motion/);
  await page.getByRole('switch', { name: '움직임 줄이기' }).click();
  await expect(root).not.toHaveClass(/reduce-motion/);
});

test('a deep link to a part this app does not have says so on its page', async ({ page }) => {
  // No phone pairing or federation bridge (as in the browser preview).
  await desktop(page);
  await page.goto('/?lang=ko#settings=mobile');
  await expect(page.locator('.settings-page')).toHaveAttribute('data-page', 'phone');
  await expect(pane(page).locator('h1')).toBeFocused();
  await expect(pane(page).locator('.settings-note')).toBeVisible();
});

test('notifications are a desktop setting: calls on, finals and sound off at first', async ({
  page,
}) => {
  await desktop(page);
  await page.goto('/?lang=ko#settings=notifications');
  const section = page.locator('[data-guide-section="notifications"]');
  await expect(section).toBeFocused();
  await expect(section.getByRole('heading', { name: '알림' })).toBeVisible();
  const finals = section.getByRole('switch', { name: '최종 응답' });
  const calls = section.getByRole('switch', { name: '호출과 오류' });
  const sound = section.getByRole('switch', { name: '소리 내기' });
  await expect(finals).toHaveAttribute('aria-checked', 'false');
  await expect(calls).toHaveAttribute('aria-checked', 'true');
  await expect(sound).toHaveAttribute('aria-checked', 'false');
  // Hidden screen content cannot reach back into what the OS already keeps.
  await expect(section).toContainText('OS 알림 기록에 남아 있을 수 있어요');
  // Each switch saves the whole choice through the shared preferences.
  await finals.click();
  await expect(finals).toHaveAttribute('aria-checked', 'true');
  await sound.click();
  await expect(sound).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => (window as any).saved)).toEqual([
    { notifications: { finals: true, calls: true, sound: false, reply: true } },
    { notifications: { finals: true, calls: true, sound: true, reply: true } },
  ]);
  await section.screenshot({ path: '.local/settings-notifications.png' });
});

test('the browser preview has no notification settings', async ({ page }) => {
  await page.goto('/?demo&lang=ko');
  await officeSettings(page, 'notifications');
  await expect(page.getByRole('switch', { name: '카드를 열면 읽음 처리' })).toBeVisible();
  await expect(page.locator('[data-guide-section="notifications"]')).toHaveCount(0);
});

test('the built-in terminal (experimental) is off by default and saves as a preference', async ({
  page,
}) => {
  await desktop(page);
  await page.goto('/?lang=ko');
  await officeSettings(page, 'terminal');
  const row = page.locator('[data-setting="builtin-terminal"]');
  await expect(row.getByText('내장 터미널 사용', { exact: true })).toBeVisible();
  const toggle = row.getByRole('switch', { name: '내장 터미널 사용' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await page.evaluate(() => (window as any).saved)).toContainEqual({
    builtinTerminal: true,
  });
  await page.screenshot({ path: '.local/builtin-terminal-setting.png', animations: 'disabled' });
});

test('Windows has no built-in terminal setting yet', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'userAgent', {
      get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140',
    }),
  );
  await desktop(page);
  await page.goto('/?lang=ko');
  await page.locator('.source-icon.icon-settings').click();
  // The menu is named for what it has here, and its state is about the prompts.
  const row = page.locator('[data-settings-row="terminal"]');
  await expect(row.locator('b')).toHaveText('터미널 권한 확인');
  await expect(row.locator('em')).toHaveCount(0);
  await expect(row.locator('.settings-value')).toHaveText('물어봄');
  await goPage(page, 'terminal');
  await expect(page.locator('.settings-pane:not([hidden]) h1')).toHaveText('터미널 권한 확인');
  await expect(page.getByText('내장 터미널은 아직 macOS·Linux에서만 써요.')).toBeVisible();
  await expect(page.locator('[data-setting="builtin-terminal"]')).toHaveCount(0);
  // Starting without prompts is not about the built-in terminal: it stays.
  await expect(page.locator('[data-setting="tmux-skip"]')).toBeVisible();
});
