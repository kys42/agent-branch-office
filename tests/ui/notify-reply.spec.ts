import { expect, test, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

// Replying from an OS notification (#575): the setting, and where a reply that did not go out
// ends up. The notification itself is macOS's; the main side is in tests/notify-reply.test.ts.
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140';
const key = (id = 'demo:0') => `office:reply-draft:v1:live:${id}`;
const KEPT = { key: 'k1', id: 'demo:0', text: '알림에서 쓴 답장\n두 번째 줄' };

/**
 * A desktop office whose app holds `kept` replies: handed out once, as main does, until `done`.
 */
async function desktop(
  page: Page,
  options: {
    kept?: { key: string; id: string; text: string; tell?: 'maybe' | 'not' }[];
    draft?: string;
    /** Storage refuses the drafts, or only the note of which replies went in. */
    blocked?: 'drafts' | 'note';
    locale?: 'ko' | 'en';
    finals?: boolean;
    /** '터미널로 보내기' (on by default). */
    send?: boolean;
  } = {},
) {
  const snapshot = demoSnapshot();
  snapshot.preferences.locale = options.locale ?? 'ko';
  if (options.finals)
    snapshot.preferences.notifications = { finals: true, calls: true, sound: false };
  await page.addInitScript(
    ({ s, options, draftKey }) => {
      const w = window as any;
      if (options.draft) localStorage.setItem(draftKey, options.draft);
      if (options.blocked) {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, value) {
          const refused =
            options.blocked === 'note' ? 'office:reply-draft-applied:' : 'office:reply-draft:';
          if (k.startsWith(refused)) throw new Error('Storage unavailable');
          return set.call(this, k, value);
        };
      }
      w.sends = [];
      w.saved = [];
      w.done = [];
      w.kept = options.kept ?? [];
      const listeners = new Set<() => void>();
      w.keep = (reply: unknown) => {
        w.kept.push(reply);
        for (const cb of listeners) cb();
      };
      w.office = {
        snapshot: async () => structuredClone(s),
        detail: async (id: string) => structuredClone(s.sessions.find((x) => x.id === id)),
        visit: async () => structuredClone(s),
        preferences: async (p: any) => {
          w.saved.push(p);
          s.preferences = { ...s.preferences, ...p };
          return structuredClone(s);
        },
        artifacts: async () => [],
        subscribe: () => () => {},
        terminalSend: async () => options.send !== false,
        terminals: async (ids: string[]) =>
          Object.fromEntries(
            ids.map((id) => [id, { kind: 'tmux', status: 'idle', canSend: true }]),
          ),
        send: async (id: string, text: string) => {
          w.sends.push({ id, text });
          if (w.deferSend)
            await new Promise<void>((resolve) => (w.finishSend ??= []).push(resolve));
          return { status: 'sent', message: 'Sent' };
        },
        onCard: (cb: any) => {
          w.showCard = (id: string) => cb({ id });
          setTimeout(() => cb({ id: 'demo:0' }), 20);
          return () => {};
        },
        card: async () => {},
        keptReplies: {
          list: async () => w.kept.splice(0),
          done: async (k: string) => {
            if (w.deaf) throw new Error('window closing');
            w.done.push(k);
          },
          onChange: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
          },
        },
      };
    },
    { s: snapshot, options, draftKey: key() },
  );
}
const field = (page: Page) => page.locator('.terminal-send-chat textarea');
const row = (page: Page) =>
  page
    .locator('[data-guide-section="notifications"]')
    .getByRole('switch', { name: '알림에서 답장', exact: true });

test.describe('on a Mac', () => {
  test.use({ userAgent: MAC });

  test('replying from notifications is on by default and says which ones get the field', async ({
    page,
  }) => {
    await desktop(page);
    await page.goto('/?lang=ko#settings=notifications');
    const section = page.locator('[data-guide-section="notifications"]');
    await expect(row(page)).toHaveAttribute('aria-checked', 'true');
    await expect(section.getByText('답장 칸이 붙어요')).toBeHidden();
    await section.getByRole('button', { name: '알림에서 답장 더 알아보기' }).click();
    await expect(section.getByText('답장 칸이 붙어요')).toBeVisible();
    await expect(section).toContainText('질문·권한 확인·오류 알림에는 붙지 않아요');
    // Final reply notifications are off by default: said, so the missing field is no riddle.
    const none = section.getByText('답장 칸이 보이지 않아요', { exact: false });
    await expect(none).toContainText('지금은 ‘최종 응답’ 알림이 꺼져 있어서');
    await section.getByRole('switch', { name: '최종 응답' }).click();
    await expect(none).toHaveCount(0);
    await row(page).click();
    await expect(row(page)).toHaveAttribute('aria-checked', 'false');
    expect(await page.evaluate(() => (window as any).saved)).toEqual([
      { notifications: { finals: true, calls: true, sound: false, reply: true } },
      { notifications: { finals: true, calls: true, sound: false, reply: false } },
    ]);
  });

  test('with sending to the terminal off there is no field either: said, alone or with the other', async ({
    page,
  }) => {
    await desktop(page, { send: false });
    await page.goto('/?lang=ko#settings=notifications');
    const section = page.locator('[data-guide-section="notifications"]');
    await expect(section).toContainText('‘최종 응답’ 알림과 ‘터미널로 보내기’가 꺼져 있어서');
    await section.getByRole('switch', { name: '최종 응답' }).click();
    await expect(section).toContainText('지금은 ‘터미널로 보내기’가 꺼져 있어서');
    await expect(section).not.toContainText('‘최종 응답’ 알림');
  });

  test('the setting reads in English and fits a narrow settings window', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 760 });
    await desktop(page, { locale: 'en' });
    await page.goto('/?lang=en#settings=notifications');
    const section = page.locator('[data-guide-section="notifications"]');
    const reply = section.getByRole('switch', { name: 'Reply from notifications', exact: true });
    await expect(reply).toBeVisible();
    await section.getByRole('button', { name: 'Learn more: Reply from notifications' }).click();
    await expect(section).toContainText("what couldn't be sent stays in the card's message box");
    expect(await section.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });
});

test.describe('on Windows', () => {
  test.use({ userAgent: WINDOWS });

  test('there is no setting for a field its notifications do not have', async ({ page }) => {
    await desktop(page, { finals: true });
    await page.goto('/?lang=ko#settings=notifications');
    const section = page.locator('[data-guide-section="notifications"]');
    await expect(section.getByRole('switch', { name: '최종 응답' })).toBeVisible();
    await expect(row(page)).toHaveCount(0);
  });
});

test('a reply that did not go out is in the card’s box, below the draft already there', async ({
  page,
}) => {
  await desktop(page, { kept: [KEPT], draft: '쓰던 글' });
  await page.goto('/#card');
  await expect(field(page)).toHaveValue(`쓰던 글\n\n${KEPT.text}`);
  // The app may forget it now, and nothing was sent.
  expect(await page.evaluate(() => (window as any).done)).toEqual(['k1']);
  expect(await page.evaluate(() => (window as any).sends)).toEqual([]);
});

test('one that comes while the card is open joins its box at once', async ({ page }) => {
  await desktop(page);
  await page.goto('/#card');
  await field(page).fill('쓰던 글');
  await page.evaluate((r) => (window as any).keep(r), KEPT);
  await expect(field(page)).toHaveValue(`쓰던 글\n\n${KEPT.text}`);
  // Another colleague's goes to that colleague's box, not this one.
  await page.evaluate((r) => (window as any).keep(r), { ...KEPT, key: 'k2', id: 'demo:1' });
  await expect
    .poll(() => page.evaluate((k) => localStorage.getItem(k), key('demo:1')))
    .toBe(KEPT.text);
  await expect(field(page)).toHaveValue(`쓰던 글\n\n${KEPT.text}`);
});

test('the big office takes one with no card open, however long', async ({ page }) => {
  const long = '가'.repeat(4100);
  await desktop(page, { kept: [{ ...KEPT, text: long }] });
  await page.goto('/?lang=ko');
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key())).toBe(long);
  expect(await page.evaluate(() => (window as any).done)).toEqual(['k1']);
});

for (const [tell, words] of [
  ['maybe', '답장이 갔는지 확인하지 못했어요. 다시 보내기 전에'],
  ['not', '답장을 보내지 못해서 여기에 두었어요'],
] as const)
  test(`one no notification could tell of (${tell}) is told of in its card, until it is dealt with`, async ({
    page,
  }) => {
    await desktop(page, { kept: [{ ...KEPT, tell }] });
    // Taken by the big office with no card open; the card is opened later.
    await page.goto('/');
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key())).toBe(KEPT.text);
    await page.goto('/?card=1#card');
    const line = page.locator('.terminal-send-kept');
    await expect(line).toContainText(words);
    await expect(field(page)).toHaveValue(KEPT.text);
    await field(page).press('Enter');
    await expect(field(page)).toHaveValue('');
    await expect(line).toHaveCount(0);
  });

test('one already told of by its notification brings no line', async ({ page }) => {
  await desktop(page, { kept: [KEPT] });
  await page.goto('/#card');
  await expect(field(page)).toHaveValue(KEPT.text);
  await expect(page.locator('.terminal-send-kept')).toHaveCount(0);
});

test('a message on its way leaves the box alone: a reply added meanwhile does not send it again', async ({
  page,
}) => {
  await desktop(page);
  await page.goto('/#card');
  await page.evaluate(() => ((window as any).deferSend = true));
  await field(page).fill('X 메시지');
  await field(page).press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).sends.length)).toBe(1);
  await page.evaluate((r) => (window as any).keep(r), KEPT);
  await expect(field(page)).toHaveValue(`X 메시지\n\n${KEPT.text}`);
  await page.evaluate(() => {
    (window as any).deferSend = false;
    (window as any).finishSend.shift()();
  });
  // Only the reply is left, and one more Enter sends only that.
  await expect(field(page)).toHaveValue(KEPT.text);
  await field(page).press('Enter');
  await expect(field(page)).toHaveValue('');
  expect(await page.evaluate(() => (window as any).sends.map((s: any) => s.text))).toEqual([
    'X 메시지',
    KEPT.text,
  ]);
});

test('all of it sent while the first is still on its way: nothing stays to be sent again', async ({
  page,
}) => {
  await desktop(page);
  await page.goto('/#card');
  await page.evaluate(() => ((window as any).deferSend = true));
  await field(page).fill('X 메시지');
  await field(page).press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).sends.length)).toBe(1);
  await page.evaluate((r) => (window as any).keep(r), KEPT);
  const whole = `X 메시지\n\n${KEPT.text}`;
  await expect(field(page)).toHaveValue(whole);
  // Another colleague's card and back: this one no longer shows that a send is under way.
  await page.evaluate(() => (window as any).showCard('demo:1'));
  await expect(field(page)).toHaveValue('');
  await page.evaluate(() => (window as any).showCard('demo:0'));
  await expect(field(page)).toHaveValue(whole);
  await field(page).press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).sends.length)).toBe(2);
  await page.evaluate(() => (window as any).finishSend.shift()());
  await expect(field(page)).toHaveValue(KEPT.text);
  await page.evaluate(() => (window as any).finishSend.shift()());
  await expect(field(page)).toHaveValue('');
  expect(await page.evaluate(() => (window as any).sends.map((s: any) => s.text))).toEqual([
    'X 메시지',
    whole,
  ]);
});

test('one the app never heard was kept, handed out again, is not added twice', async ({ page }) => {
  await desktop(page, { draft: '쓰던 글' });
  await page.goto('/#card');
  await expect(field(page)).toHaveValue('쓰던 글');
  const box = `쓰던 글\n\n${KEPT.text}`;
  // In the box, but the app was never told; the next one with it is not held up by that.
  await page.evaluate(
    (replies) => {
      const w = window as any;
      w.deaf = true;
      w.kept.push(replies[0]);
      w.keep(replies[1]);
    },
    [KEPT, { ...KEPT, key: 'k2', id: 'demo:1' }],
  );
  await expect(field(page)).toHaveValue(box);
  await expect
    .poll(() => page.evaluate((k) => localStorage.getItem(k), key('demo:1')))
    .toBe(KEPT.text);
  // Handed out again (its lease ran out): only acknowledged.
  await page.evaluate((r) => {
    (window as any).deaf = false;
    (window as any).keep(r);
  }, KEPT);
  await expect.poll(() => page.evaluate(() => (window as any).done)).toEqual(['k1']);
  await expect(field(page)).toHaveValue(box);
  // Again after the person erased it: it does not come back.
  await field(page).fill('');
  await page.evaluate((r) => (window as any).keep(r), KEPT);
  await expect.poll(() => page.evaluate(() => (window as any).done)).toEqual(['k1', 'k1']);
  await expect(field(page)).toHaveValue('');
  // And after a restart, from another window.
  const other = await page.context().newPage();
  await desktop(other, { kept: [KEPT] });
  await other.goto('/?lang=ko');
  await expect.poll(() => other.evaluate(() => (window as any).done)).toEqual(['k1']);
  expect(await other.evaluate((k) => localStorage.getItem(k), key())).toBeNull();
});

test('without room to note that it was added, the box stays as it was', async ({ page }) => {
  await desktop(page, { kept: [KEPT], draft: '쓰던 글', blocked: 'note' });
  await page.goto('/#card');
  await expect.poll(() => page.evaluate(() => (window as any).kept.length)).toBe(0);
  await expect(field(page)).toHaveValue('쓰던 글');
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as any).done)).toEqual([]);
  expect(await page.evaluate((k) => localStorage.getItem(k), key())).toBe('쓰던 글');
});

test('one that could not be saved here stays with the app', async ({ page }) => {
  await desktop(page, { kept: [KEPT], blocked: 'drafts' });
  await page.goto('/#card');
  await expect(field(page)).toBeVisible();
  // It was taken, tried, and never told done.
  await expect.poll(() => page.evaluate(() => (window as any).kept.length)).toBe(0);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as any).done)).toEqual([]);
});
