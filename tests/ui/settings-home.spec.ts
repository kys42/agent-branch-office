import { expect, test, type Page } from '@playwright/test';
import './korean';
import { SETTINGS_PAGES } from '../../src/shared/settings';
import { goPage, openSettings, pane, setting, settingsOffice, unfold } from './settings-office';

// #578: the settings' home, its menus' pages, and the search over all of them.

const search = (page: Page) => page.getByRole('combobox', { name: '설정 검색' });
const root = (page: Page) => page.locator('.settings-page');
const row = (page: Page, menu: string) => page.locator(`[data-settings-row="${menu}"]`);
const saved = (page: Page) => page.evaluate(() => (window as any).saved);
const BRIEF_ON = { sessionBrief: { enabled: true, noticeSeen: true, engine: 'claude' as const } };

test('the home lists fifteen menus in three groups, each with its state and one way in', async ({
  page,
}) => {
  await settingsOffice(page, { offices: true });
  await openSettings(page);
  const home = pane(page);
  await expect(home.getByRole('heading', { level: 2 })).toHaveText([
    '주요 기능',
    '평소 쓰는 화면',
    '데이터와 앱',
  ]);
  await expect(home.locator('[data-settings-row]')).toHaveCount(SETTINGS_PAGES.length);
  await expect(home.locator('button button, button [role=switch]')).toHaveCount(0);
  await expect(home.getByRole('switch')).toHaveCount(3);
  await expect(row(page, 'reply').locator('.settings-value')).toHaveText('보내기만 켜짐');
  await expect(row(page, 'federation').locator('.settings-value')).toHaveText('1곳 연결됨');
  await expect(row(page, 'phone').locator('.settings-value')).toHaveText('꺼짐');
  // A state follows what another window saved.
  await page.evaluate(() => (window as any).push({ textSize: 'large', paused: true }));
  await expect(row(page, 'look').locator('.settings-value')).toHaveText('크게 · 파랑');
  await expect(row(page, 'data').locator('.settings-value')).toHaveText('수집 쉬는 중');
});

test('a switch on the home changes the feature without opening its page', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page);
  const terminal = row(page, 'terminal').getByRole('switch', { name: '내장 터미널' });
  await expect(terminal).toHaveAttribute('aria-checked', 'false');
  await terminal.click();
  await expect(terminal).toHaveAttribute('aria-checked', 'true');
  await expect(root(page)).toHaveAttribute('data-page', 'home');
  await row(page, 'quick').getByRole('switch').click();
  await expect(row(page, 'quick').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  expect(await saved(page)).toHaveLength(2);
});

test('the brief asks once before anything is sent, from the home switch too', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page);
  const brief = row(page, 'brief').getByRole('switch');
  await brief.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(brief).toHaveAttribute('aria-checked', 'false');
  expect(await saved(page)).toEqual([]);

  await brief.click();
  await dialog.getByRole('combobox').selectOption('codex');
  await dialog.locator('.button.primary').click();
  await expect(brief).toHaveAttribute('aria-checked', 'true');
  expect(await saved(page)).toEqual([
    { sessionBrief: { enabled: true, noticeSeen: true, engine: 'codex' } },
  ]);
  // Agreed once: off and on again only saves.
  await brief.click();
  await expect(brief).toHaveAttribute('aria-checked', 'false');
  await brief.click();
  await expect(dialog).toBeHidden();
  await expect(brief).toHaveAttribute('aria-checked', 'true');
});

test('sending and answering still ask the app, which asks the person', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page, 'answers');
  await setting(page, 'answer-questions').getByRole('switch').click();
  await setting(page, 'terminal-send').getByRole('switch').click();
  await expect(setting(page, 'terminal-send').getByRole('switch')).toHaveAttribute(
    'aria-checked',
    'false',
  );
  expect(await page.evaluate(() => (window as any).asked)).toEqual([
    ['answers', { questions: true }],
    ['send', false],
  ]);
});

test('a feature that is off hides what depends on it, and nothing that still applies', async ({
  page,
}) => {
  await settingsOffice(page);
  await openSettings(page, 'terminal');
  for (const id of ['builtin-terminal-window', 'builtin-terminal-sleep', 'builtin-terminal-on-top'])
    await expect(setting(page, id)).toHaveCount(0);
  // Sessions already running, and what every terminal follows.
  for (const id of ['builtin-terminal-list', 'term-font-size', 'term-theme', 'tmux-skip'])
    await expect(setting(page, id)).toBeVisible();
  await expect(pane(page).locator('.settings-advanced')).toHaveCount(0);
  await setting(page, 'builtin-terminal').getByRole('switch').click();
  await expect(setting(page, 'builtin-terminal-window')).toBeVisible();
  await expect(pane(page).locator('.settings-advanced')).toBeVisible();
});

test('warnings are in sight, long text is folded', async ({ page }) => {
  await settingsOffice(page);
  for (const [section, id] of [
    ['brief', 'brief'],
    ['terminal', 'tmux-skip'],
    ['reply', 'terminal-send'],
    ['reply', 'answer-questions'],
    ['reply', 'answer-permissions'],
  ]) {
    await openSettings(page, section);
    await page.reload();
    await expect(setting(page, id).locator('.setting-warn')).toBeVisible();
    const more = setting(page, id).locator('.setting-more');
    await expect(more.locator('p')).toBeHidden();
    await more.locator('summary').click();
    await expect(more.locator('p')).toBeVisible();
  }
});

test('back returns to the row and the place on the home', async ({ page }) => {
  await settingsOffice(page);
  await page.setViewportSize({ width: 640, height: 420 });
  await openSettings(page);
  await row(page, 'app').scrollIntoViewIfNeeded();
  const top = () => row(page, 'app').evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const before = await top();
  await row(page, 'app').locator('.settings-nav-row').click();
  await expect(pane(page).locator('h1')).toBeFocused();
  await expect(pane(page).locator('h1')).toBeInViewport();
  await page.getByRole('button', { name: '설정, 뒤로' }).click();
  await expect(row(page, 'app').locator('.settings-nav-row')).toBeFocused();
  expect(Math.abs((await top()) - before)).toBeLessThan(3);
  // A screen's own page goes back to the screens, then home. Escape does the same.
  await goPage(page, 'views/tiny');
  await page.keyboard.press('Escape');
  await expect(root(page)).toHaveAttribute('data-page', 'views');
  await expect(pane(page).locator('[data-settings-page="views/tiny"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(root(page)).toHaveAttribute('data-page', 'home');
});

test('going back keeps what was half done, and saves the slider that was moving', async ({
  page,
}) => {
  await settingsOffice(page, { offices: true });
  await openSettings(page, 'federation');
  const name = setting(page, 'federation-offices').locator('input[name=label]');
  await name.fill('새 이름');
  await goPage(page, 'look');
  await setting(page, 'glass').getByRole('slider').fill('30');
  await page.locator('.settings-back').click();
  await expect.poll(() => saved(page)).toEqual([{ windowGlass: 30 }]);
  await goPage(page, 'federation');
  await expect(name).toHaveValue('새 이름');
});

test('only the preview in sight is drawn', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page);
  await goPage(page, 'views/pet');
  await expect(pane(page).locator('.mode-preview-box')).toHaveCount(1);
  await goPage(page, 'views/dock');
  await expect(page.locator('.mode-preview-box > *')).toHaveCount(
    await pane(page).locator('.mode-preview-box > *').count(),
  );
});

test('the search finds menus and settings in either language and marks what matched', async ({
  page,
}) => {
  await settingsOffice(page);
  await openSettings(page);
  await search(page).fill('글자');
  const results = page.getByRole('listbox');
  await expect(results.getByRole('option').first()).toHaveAttribute('data-result', 'look');
  await expect(results.locator('[data-result="look"] mark')).toHaveText(['글자', '글자']);
  await expect(results.locator('[data-result="item-term-font-size"]')).toBeVisible();
  await search(page).fill('font');
  await expect(results.locator('[data-result="item-reading-font"]')).toBeVisible();
  await search(page).fill('없는설정');
  await expect(page.locator('.settings-none')).toBeVisible();
  await expect(results.getByRole('option')).toHaveCount(0);
});

test('the keyboard picks a result: it opens the fold, marks the row and moves the focus', async ({
  page,
}) => {
  await settingsOffice(page);
  await openSettings(page);
  await search(page).fill('패널 폭');
  await expect(page.locator('[data-result="item-panel-reset"]')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await search(page).press('Enter');
  const found = setting(page, 'panel-reset');
  await expect(found).toBeFocused();
  await expect(found).toHaveAttribute('data-found', '');
  await expect(found).toBeInViewport();
  await expect(search(page)).toHaveValue('');
  await expect(found).not.toHaveAttribute('data-found', '', { timeout: 6000 });

  // Arrows go round, and the list says which one is active.
  await search(page).fill('책상');
  const options = page.getByRole('option');
  await search(page).press('ArrowUp');
  await expect(options.last()).toHaveAttribute('aria-selected', 'true');
  await expect(options.last()).toBeInViewport();
  await search(page).press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await expect(search(page)).toHaveAttribute(
    'aria-activedescendant',
    (await options.first().getAttribute('id'))!,
  );
});

test('a setting whose feature is off leads to the switch that brings it back', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page);
  await search(page).fill('재우기까지');
  const result = page.locator('[data-result="item-builtin-terminal-sleep-minutes"]');
  await expect(result).toContainText('내장 터미널 사용');
  await result.click();
  await expect(setting(page, 'builtin-terminal')).toBeFocused();
});

test('Escape clears the search, then goes back', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page, 'look');
  await search(page).fill('알림');
  await expect(pane(page)).toHaveCount(0);
  await search(page).press('Escape');
  await expect(search(page)).toHaveValue('');
  await expect(root(page)).toHaveAttribute('data-page', 'look');
  await expect(setting(page, 'text-size')).toBeVisible();
  await search(page).press('Escape');
  await expect(root(page)).toHaveAttribute('data-page', 'home');
});

test('Enter that ends a Korean syllable never picks a result', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page);
  await search(page).focus();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: '알림', selectionStart: 2, selectionEnd: 2 });
  await expect(page.locator('[data-result="notifications"]')).toBeVisible();
  for (const key of ['Enter', 'Escape', 'ArrowDown'])
    await search(page).evaluate(
      (el, key) =>
        el.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing: true }),
        ),
      key,
    );
  await expect(root(page)).toHaveAttribute('data-page', 'home');
  await expect(search(page)).toHaveValue('알림');
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  // A half-typed syllable that matches nothing keeps the results.
  await cdp.send('Input.imeSetComposition', { text: '알림ㅋ', selectionStart: 3, selectionEnd: 3 });
  await expect(page.locator('[data-result="notifications"]')).toBeVisible();
  await cdp.send('Input.imeSetComposition', { text: '알림', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '알림' });
  await search(page).press('Enter');
  await expect(root(page)).toHaveAttribute('data-page', 'notifications');
});

test('hidden screen content stays hidden: no project or path on any page or in the search', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await settingsOffice(page, {
    offices: true,
    prefs: {
      ...BRIEF_ON,
      builtinTerminal: true,
      privacy: true,
      excludedProjects: ['agent-office'],
      claudeExtraDirs: ['/Users/someone/secret-claude'],
      zoneRules: [{ id: 'r', name: '비밀 구역', match: 'folder', value: '/Users/someone/work' }],
    } as never,
  });
  await openSettings(page);
  const secrets = /agent-office|api-server|secret-claude|someone|비밀 구역|\/work\/app/;
  for (const menu of [...SETTINGS_PAGES, 'views/dock', 'views/office']) {
    await goPage(page, menu);
    await unfold(page);
    await page.waitForTimeout(80);
    const text = await pane(page).evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('*')]
        .filter((x) => !x.closest('.mode-preview-box'))
        .flatMap((x) => [
          x.title,
          x.getAttribute('aria-label') ?? '',
          (x as HTMLInputElement).value ?? '',
          x.children.length ? '' : (x.textContent ?? ''),
        ])
        .join('\n'),
    );
    expect(text, menu).not.toMatch(secrets);
  }
  await search(page).fill('someone');
  await expect(page.getByRole('option')).toHaveCount(0);
});

for (const [name, width, lang, dark, size] of [
  ['360px, largest text', 360, 'ko', false, 'larger'],
  ['360px, largest text, English, dark', 360, 'en', true, 'larger'],
  ['400px, English', 400, 'en', false, 'normal'],
  ['1280px', 1280, 'ko', true, 'normal'],
] as const)
  test(`every page fits: ${name}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce' });
    await settingsOffice(page, {
      locale: lang,
      phone: true,
      offices: true,
      prefs: { ...BRIEF_ON, builtinTerminal: true, textSize: size, windowGlass: 20 },
    });
    await page.setViewportSize({ width, height: 800 });
    await openSettings(page, '', lang);
    const check = async (where: string) => {
      const problems = await page.locator('.settings-page').evaluate((el) => {
        const out: string[] = [];
        const parse = (c: string) => {
          const m = c.match(/[\d.]+/g)!.map(Number);
          const k = c.startsWith('color(') ? 255 : 1;
          return { rgb: m.slice(0, 3).map((v) => v * k), a: m[3] ?? 1 };
        };
        const lum = (rgb: number[]) => {
          const [r, g, b] = rgb.map((v) => {
            const s = v / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const behind = (x: Element | null) => {
          const layers: { rgb: number[]; a: number }[] = [];
          for (let up = x; up; up = up.parentElement) {
            const c = parse(getComputedStyle(up).backgroundColor);
            if (c.a) layers.push(c);
            if (c.a === 1) break;
          }
          let rgb = [255, 255, 255];
          for (const l of layers.reverse()) rgb = rgb.map((v, i) => l.rgb[i] * l.a + v * (1 - l.a));
          return rgb;
        };
        const W = document.documentElement.clientWidth;
        if (document.documentElement.scrollWidth > W) out.push('page scrolls sideways');
        for (const x of el.querySelectorAll<HTMLElement>('*')) {
          // Pictures of the office, and what scrolls by itself.
          if (x.closest('.mode-preview-box, svg, .sr-only, .brief-usage table, canvas')) continue;
          const r = x.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          const what = `${x.tagName}.${x.className} "${x.textContent?.slice(0, 24)}"`;
          if (r.right > W + 1 || r.left < -1) out.push(`outside ${what}`);
          const own = [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
          if (!own) continue;
          const s = getComputedStyle(x);
          if (
            x.scrollWidth > x.clientWidth + 1 &&
            s.overflowX !== 'visible' &&
            s.display !== 'inline'
          )
            out.push(`clipped ${what}`);
          // Swatches, previews and disabled controls carry no reading text of this page.
          if (x.closest(':disabled, .term-theme-swatch, .term-swatch, .text-preview, option'))
            continue;
          const [a, b] = [lum(parse(s.color).rgb), lum(behind(x))].sort((p, q) => q - p);
          const ratio = (a + 0.05) / (b + 0.05);
          if (ratio < 4.5) out.push(`contrast ${ratio.toFixed(2)} ${what}`);
        }
        return [...new Set(out)];
      });
      expect.soft(problems, where).toEqual([]);
    };
    await check('home');
    for (const menu of [
      ...SETTINGS_PAGES,
      'views/pet',
      'views/dock',
      'views/tiny',
      'views/office',
    ]) {
      await goPage(page, menu);
      await unfold(page);
      await page.waitForTimeout(80);
      await check(menu);
    }
    await page
      .getByRole('combobox')
      .first()
      .fill(lang === 'ko' ? '터미널' : 'terminal');
    await check('search');
  });

test('the big office page has the same home, comes back to the last page, and the palette opens a menu', async ({
  page,
}) => {
  await settingsOffice(page);
  await page.goto('/?lang=ko');
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await expect(root(page)).toHaveAttribute('data-page', 'home');
  await pane(page).locator('[data-settings-page="chat"]').click();
  await page.locator('.source-icon.icon-office').click();
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await expect(root(page)).toHaveAttribute('data-page', 'chat');

  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog').getByRole('combobox');
  // Nothing typed, or only 'settings': the menus stay out of the way.
  await expect(page.getByRole('option', { name: /글자와 색/ })).toHaveCount(0);
  await palette.fill('글자와');
  await page.getByRole('option', { name: /글자와 색/ }).click();
  await expect(root(page)).toHaveAttribute('data-page', 'look');
});

test('a browser with the sample office shows only what it can do', async ({ page }) => {
  await page.goto('/?demo=1&lang=ko');
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await expect(row(page, 'look')).toBeVisible();
  for (const menu of ['terminal', 'reply', 'quick', 'phone', 'federation'])
    await expect(row(page, menu)).toHaveCount(0);
});
