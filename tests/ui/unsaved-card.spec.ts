import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import { makeBookmark } from '../../src/shared/bookmarks';
import type { InputRequest } from '../../src/shared/types';

/**
 * A card window tells the app while something typed in it is not saved (#574): the app then keeps
 * that window and opens the next colleague in another (tests/card-window-unsaved.test.ts). What
 * differs from what is saved counts, nothing else: opened untouched, typed back or saved is over.
 */
const QUESTION: InputRequest = {
  kind: 'question',
  questions: [
    {
      header: 'Fruit',
      question: 'Pick fruits',
      multiSelect: true,
      options: [{ label: 'Apple' }, { label: 'Banana' }],
    },
    {
      header: 'Size',
      question: 'Pick a size',
      multiSelect: false,
      options: [{ label: 'Small' }, { label: 'Large' }],
    },
  ],
};
async function card(page: Page, asks = false) {
  await page.setViewportSize({ width: 480, height: 760 });
  const snapshot = demoSnapshot();
  const now = Date.now();
  const s = snapshot.sessions[0];
  s.notes = '업무 메모';
  snapshot.notices = [];
  if (asks)
    Object.assign(s, {
      status: 'call',
      observedStatus: 'call',
      updatedAt: now,
      events: [
        {
          id: 'ask:tool0',
          kind: 'tool',
          text: '도구 실행',
          tool: 'AskUserQuestion',
          intent: 'request-input',
          callId: 'ask',
          at: now - 1000,
          sourceRef: 'x',
          request: QUESTION,
        },
      ],
    });
  const saved = asks ? [] : [makeBookmark(s, s.events, s.events[0].id, 'b-0', now, '덧붙인 글')!];
  snapshot.bookmarked = { [s.id]: saved.map((b) => b.eventId) };
  snapshot.bookmarkStamp = '1';
  await page.addInitScript(
    ({ snapshot, saved }) => {
      const w = window as any;
      w.told = [];
      const push = () => {
        snapshot.version++;
        w.publish?.(structuredClone(snapshot));
        return structuredClone(snapshot);
      };
      w.office = {
        cardUnsaved: (on: boolean) => w.told.push(on),
        snapshot: async () => structuredClone(snapshot),
        detail: async (id: string) => structuredClone(snapshot.sessions.find((x) => x.id === id)),
        visit: async () => structuredClone(snapshot),
        artifacts: async () => [],
        search: async () => [],
        subscribe: (cb: any) => {
          w.publish = cb;
          return () => {};
        },
        patch: async (id: string, p: any) => {
          Object.assign(
            snapshot.sessions.find((x) => x.id === id)!,
            p,
          );
          return push();
        },
        preferences: async (p: any) => {
          Object.assign(snapshot.preferences, p);
          return push();
        },
        bookmarks: async () => structuredClone({ bookmarks: saved, total: 1, more: false }),
        bookmarkNote: async (_id: string, note: string) => {
          saved[0].note = note;
          push();
          return structuredClone(saved[0]);
        },
        terminalSend: async () => true,
        terminals: async (ids: string[]) =>
          Object.fromEntries(
            ids.map((id) => [
              id,
              {
                kind: 'tmux',
                label: 'work:1.0',
                status: 'idle',
                canSend: true,
                canFocus: true,
              },
            ]),
          ),
        prompt: async () => ({
          status: 'ready',
          agent: 'Claude',
          kind: 'question',
          eventId: 'ask:tool0',
          callId: 'ask',
          choices: [],
          other: [false, true],
        }),
        answer: async () => ({ status: 'answered', message: '답했어요' }),
        answerSettings: async () => ({ questions: 'on', permissions: 'on' }),
        renameSession: async () => ({ status: 'sent', message: '' }),
        handoff: async () => ({ markdown: '# 인수인계', revision: 'r', createdAt: Date.now() }),
        card: async () => {},
        onCard: (cb: any) => {
          w.show = cb;
          setTimeout(() => cb({ id: 'demo:0' }), 20);
          return () => {};
        },
      };
    },
    { snapshot, saved },
  );
  await page.goto('/#card');
  const aside = page.getByRole('complementary', { name: '동료의 업무 카드' });
  await expect(aside).toBeVisible();
  /** What the app was told since the last time. */
  const told = async (...expected: boolean[]) => {
    await expect
      .poll(() => page.evaluate(() => (window as any).told as boolean[]), {
        message: `told ${expected.join(', ')}`,
      })
      .toEqual(expected);
    await page.evaluate(() => ((window as any).told = []));
  };
  const menu = async (name: string) => {
    await page.getByRole('button', { name: '카드 메뉴' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  return { aside, told, menu };
}

test('A memo and a note on a bookmark count until saved or typed back', async ({ page }) => {
  const { aside, told } = await card(page);
  await aside.getByRole('tab', { name: '기억 메모' }).click();
  const memo = aside.locator('#notes');
  await memo.fill('쓰던 메모');
  await told(true);
  await memo.fill('업무 메모');
  await told(false);
  await memo.fill('고친 메모');
  await told(true);
  await aside.getByRole('button', { name: '메모 저장' }).click();
  await told(false);
  await aside.getByRole('button', { name: '메모 고치기' }).click();
  const note = aside.locator('.bookmark-card textarea');
  await note.fill('덧붙인 글 더');
  await told(true);
  await note.fill('덧붙인 글');
  await told(false);
});

test('Another colleague shown, nothing of the one before is left to keep', async ({ page }) => {
  const { aside, told } = await card(page);
  await aside.getByRole('tab', { name: '기억 메모' }).click();
  await aside.locator('#notes').fill('쓰던 메모');
  await told(true);
  // The window put away: its page draws nobody.
  await page.evaluate(() => (window as any).show(null));
  await told(false);
});

test('An answer being picked counts until it is taken back or sent', async ({ page }) => {
  const { aside, told } = await card(page, true);
  const apple = aside.getByRole('checkbox', { name: /Apple/ });
  await apple.click();
  await told(true);
  await apple.click();
  await told(false);
  await aside.getByRole('button', { name: '직접 입력' }).click();
  const own = aside.locator('.request-card').getByRole('textbox');
  await own.fill('망고');
  await told(true);
  await own.fill('');
  await told(false);
  await own.fill('망고');
  await apple.click();
  await told(true);
  await aside.getByRole('button', { name: '답 보내기' }).click();
  await told(false);
});

test('A name editor opened and left as it was is not unsaved', async ({ page }) => {
  const { aside, told, menu } = await card(page);
  for (const [item, label] of [
    ['사무실 별명 바꾸기', '새 별명'],
    ['세션 제목 바꾸기', '새 세션 제목'],
  ]) {
    await menu(item);
    const input = aside.locator('.name-editor').getByLabel(label);
    const before = await input.inputValue();
    await page.waitForTimeout(100);
    await told();
    await input.fill(`${before} 새로`);
    await told(true);
    await input.fill(before);
    await told(false);
    await input.press(item.startsWith('사무실') ? 'Enter' : 'Escape');
    await expect(input).toHaveCount(0);
    await told();
  }
});

test('The zone form counts once something is chosen or named in it', async ({ page }) => {
  const { aside, told, menu } = await card(page);
  await menu('구역');
  const editor = page.locator('.zone-editor');
  await expect(editor).toBeVisible();
  await page.waitForTimeout(100);
  await told();
  await editor.getByLabel('새 구역 이름').fill('리서치');
  await told(true);
  await editor.getByLabel('새 구역 이름').fill('');
  await told(false);
  const scopes = editor.getByRole('radio');
  await scopes.last().check();
  await told(true);
  await scopes.first().check();
  await told(false);
  await expect(aside).toBeVisible();
});

test('A hand-over counts once it is changed', async ({ page }) => {
  const { told, menu } = await card(page);
  await menu('인수인계 꾸리기');
  const text = page.getByRole('dialog').getByRole('textbox');
  await expect(text).toHaveValue('# 인수인계');
  await page.waitForTimeout(100);
  await told();
  await text.fill('# 고친 인수인계');
  await told(true);
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).first().click();
  await told(false);
});
