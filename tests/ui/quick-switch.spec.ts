import { test, expect, type Page } from '@playwright/test';
import { demoSnapshot } from '../../src/lib/demo';
import { sessionName } from '../../src/shared/office';
import { QUICK_SWITCH_SIZE } from '../../src/shared/quick-switch';
import type { QuickSwitchContext, Session, Snapshot } from '../../src/shared/types';
import './korean';

// SWITCH_SHOTS=<dir>: pictures of the window for a look, light and dark.
const SHOTS = process.env.SWITCH_SHOTS;
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
}

/**
 * The quick switch window (`#switch`) with a desktop bridge that records what it asks for.
 * `context`: what the main process tells it besides the dock's look.
 */
async function open(page: Page, snapshot: Snapshot, context: Partial<QuickSwitchContext> = {}) {
  await page.addInitScript(
    ({ s, context }) => {
      const w = window as any;
      w.fixture = s;
      w.calls = [];
      w.office = {
        snapshot: async () => structuredClone(w.fixture),
        detail: async (id: string) =>
          structuredClone(w.fixture.sessions.find((x: any) => x.id === id)),
        visit: async () => structuredClone(w.fixture),
        artifacts: async () => [],
        search: async () => [],
        subscribe: (cb: any) => {
          w.publish = () => {
            w.fixture.version = (w.fixture.version ?? 0) + 1;
            cb(structuredClone(w.fixture));
          };
          return () => {};
        },
        notices: async () => structuredClone(w.fixture),
        quickSwitch: {
          open: async () => void w.calls.push(['open']),
          close: async () => void w.calls.push(['close']),
          select: async (id: string) => void w.calls.push(['select', id]),
          command: async (id: string) => void w.calls.push(['command', id]),
          context: async () => ({ mode: 'row', tiny: false, termManager: false, ...context }),
          status: async () => ({
            enabled: true,
            keys: 'Alt+CommandOrControl+K',
            registered: true,
            failed: false,
          }),
          onOpen: (cb: () => void) => {
            w.reopen = cb;
            return () => {};
          },
        },
      };
    },
    { s: snapshot, context },
  );
  await page.goto('/#switch');
}

/** Distinct last-activity times, newest not first in the list as given; nobody waiting. */
function fixture() {
  const s = demoSnapshot();
  const now = Date.now();
  s.sessions = s.sessions.map((x, i) => ({
    ...x,
    updatedAt: now - ((i * 5) % s.sessions.length) * 60_000,
    status: ['call', 'error'].includes(x.status) ? ('idle' as const) : x.status,
  }));
  s.notices = [];
  return s;
}
const calls = (page: Page) => page.evaluate(() => (window as any).calls as unknown[][]);

test('Quick switch lists sessions by last activity, the newest chosen, and opens one with ↓ Enter', async ({
  page,
}) => {
  const s = fixture();
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('group', { name: '최근 세션' })).toBeVisible();
  const ordered = [...s.sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  const options = dialog.getByRole('option');
  await expect(options.first()).toContainText(sessionName(ordered[0]));
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await expect(options.nth(1)).toContainText(sessionName(ordered[1]));
  // Typing goes straight to the search box; no app actions in this window.
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await expect(dialog.getByRole('group', { name: '이동 · 설정' })).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  // The window closes itself in main once the card has the keys: only the choice is sent.
  await expect.poll(() => calls(page)).toEqual([['select', ordered[1].id]]);
  // Handing over to the card: keys typed meanwhile neither search nor choose again.
  const box = dialog.getByRole('combobox');
  await page.keyboard.type('설정');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  await expect(box).toHaveValue('');
  expect(await calls(page)).toEqual([['select', ordered[1].id]]);
});

test('Quick switch filters as ⌘K does and closes on Esc', async ({ page }) => {
  const s = fixture();
  await open(page, s);
  const target = s.sessions[3];
  const name = sessionName(target);
  // The search box has the keys as the window opens; the words go there.
  const box = page.getByRole('combobox');
  await expect(box).toBeFocused();
  await box.fill(name);
  const options = page.getByRole('option');
  await expect(options.first()).toContainText(name);
  await page.keyboard.press('Escape');
  await expect.poll(() => calls(page)).toEqual([['close']]);
});

test('Quick switch ignores Enter while Korean is still composing, and starts over on each open', async ({
  page,
}) => {
  const s = fixture();
  await open(page, s);
  const box = page.getByRole('combobox');
  // A query with a match chosen: only the composition keeps Enter from opening it.
  await box.fill(sessionName(s.sessions[2]));
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await box.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await page.waitForTimeout(150);
  expect(await calls(page)).toEqual([]);
  // The window is reused: the next open has an empty search with the first session chosen.
  await page.evaluate(() => (window as any).reopen());
  await expect(page.getByRole('combobox')).toHaveValue('');
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
});

test('Quick switch finds settings and dock commands by search, and runs them in main', async ({
  page,
}) => {
  await open(page, fixture());
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const commands = dialog.getByRole('group', { name: '이동 · 설정' });
  await expect(dialog.getByRole('group', { name: '최근 세션' })).toBeVisible();
  await expect(commands).toHaveCount(0);
  const box = page.getByRole('combobox');
  await box.fill('설정');
  await expect(commands.getByRole('option', { name: /설정 창 열기/ })).toBeVisible();
  // Only what works from the dock: none of the big office's own views.
  await expect(commands.getByRole('option', { name: '설정', exact: true })).toHaveCount(0);
  await box.fill('바닥');
  const floor = commands.getByRole('option', { name: /데스크 보기 바꾸기 · 바닥/ });
  await expect(floor).toBeVisible();
  // The row is the look now: not offered.
  await expect(commands.getByRole('option', { name: /데스크 보기 바꾸기 · 책상 줄/ })).toHaveCount(
    0,
  );
  await floor.click();
  await expect.poll(() => calls(page)).toEqual([['command', 'dock-floor']]);
});

test('Quick switch leaves subagents out of the recent list but finds them by search', async ({
  page,
}) => {
  const s = fixture();
  const parent = s.sessions[0];
  const helper = {
    ...parent,
    id: `${parent.id}-helper`,
    nativeId: `${parent.nativeId}-helper`,
    title: 'explorer-subagent-xyz',
    alias: '',
    agentName: undefined,
    actor: undefined,
    resident: undefined,
    pinned: true,
    status: 'work' as const,
    updatedAt: Date.now() + 60_000,
    parentId: parent.id,
    relation: { kind: 'subagent' as const, parentNativeId: parent.nativeId, source: 'test' },
  };
  s.sessions = [...s.sessions, helper];
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const recent = dialog.getByRole('group', { name: '최근 세션' });
  await expect(recent.getByRole('option').first()).toBeVisible();
  await expect(recent.getByRole('option', { name: /explorer-subagent-xyz/ })).toHaveCount(0);
  await page.getByRole('combobox').fill('explorer-subagent');
  const found = dialog.getByRole('option', { name: /explorer-subagent-xyz/ });
  await expect(found.first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual([['select', helper.id]]);
});

test('Quick switch lets the list be used again when a choice is refused', async ({ page }) => {
  const s = fixture();
  await open(page, s);
  await page.evaluate(() => {
    const w = window as any;
    const select = w.office.quickSwitch.select;
    let first = true;
    w.office.quickSwitch.select = async (id: string) => {
      if (first) {
        first = false;
        w.calls.push(['refused', id]);
        throw new Error('refused');
      }
      return select(id);
    };
  });
  const box = page.getByRole('combobox');
  // The list loads after the window opens: Enter on an empty list chooses nothing.
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  await expect(dialog.getByRole('option').first()).toBeVisible();
  await expect(box).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toHaveLength(1);
  await expect(box).not.toHaveAttribute('readonly', '');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await calls(page)).map((c) => c[0]))
    .toEqual(['refused', 'select']);
});

/**
 * Gone from the office with its question unanswered, as the collector gives it: the status says
 * it went home, and what still waits is the question's unread notice.
 */
function away(s: Snapshot, x: Session, zone: 'waiting' | 'archive', at: number) {
  Object.assign(x, { status: 'sleep', zone, updatedAt: at });
  s.notices = [
    ...(s.notices ?? []),
    {
      id: `${x.id}::question`,
      sessionId: x.id,
      eventId: 'question',
      kind: 'attention',
      text: '확인이 필요한 질문이 있어요',
      at,
      receivedAt: at,
      version: 'q',
      seenAt: null,
      viewedAt: null,
      dismissedAt: null,
      resolvedAt: null,
      bootstrap: false,
    },
  ];
}
/** Those of the office waiting for an answer, latest first: J/K's order with nobody pinned. */
function waiting(s: Snapshot, count: number) {
  const office = s.sessions
    .filter((x) => x.zone === 'office')
    .sort((a, b) => b.updatedAt - a.updatedAt);
  // Not the session last active: that one stays the first choice, further down.
  const calling = office.slice(1, 1 + count);
  for (const x of calling) x.status = 'call';
  return { calling, last: office[0] };
}
const byActivity = (s: Snapshot) => [...s.sessions].sort((a, b) => b.updatedAt - a.updatedAt);
const names = (list: Session[]) => list.map((x) => new RegExp(sessionName(x)));

test('Quick switch puts those waiting for an answer on top, the last session still chosen', async ({
  page,
}) => {
  const s = fixture();
  const { calling, last } = waiting(s, 4);
  // The window's own size: what is chosen has to be in sight below the group.
  await page.setViewportSize(QUICK_SWITCH_SIZE);
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const top = dialog.getByRole('group', { name: '응답 필요' }).getByRole('option');
  const recent = dialog.getByRole('group', { name: '최근 세션' }).getByRole('option');
  // Three at most; the fourth stays among the recent ones, with its mark, and nobody twice.
  await expect(top).toHaveText(names(calling.slice(0, 3)));
  const rest = byActivity(s).filter((x) => !calling.slice(0, 3).includes(x));
  await expect(recent).toHaveText(names(rest));
  await expect(recent.filter({ hasText: sessionName(calling[3]) })).toContainText('나를 기다려요');
  // Enter goes where it always did: the session last active.
  const chosen = dialog.getByRole('option', { selected: true });
  await expect(chosen).toContainText(sessionName(last));
  await expect(chosen).toBeInViewport({ ratio: 1 });
  await shots(page, 'calling');
  // ↓ the one before it, ↑ up into those waiting.
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('option', { selected: true })).toContainText(sessionName(rest[1]));
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(dialog.getByRole('option', { selected: true })).toContainText(
    sessionName(calling[2]),
  );
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual([['select', calling[2].id]]);
});

test('Quick switch keeps the row the person moved to when a call comes in above it', async ({
  page,
}) => {
  const s = fixture();
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const [first, second] = byActivity(s);
  const selected = dialog.getByRole('option', { selected: true });
  await expect(selected).toContainText(sessionName(first));
  await expect(dialog.getByRole('group', { name: '응답 필요' })).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(selected).toContainText(sessionName(second));
  const caller = byActivity(s).findLast((x) => x.zone === 'office')!;
  await page.evaluate((id) => {
    const w = window as any;
    w.fixture.sessions.find((x: any) => x.id === id).status = 'call';
    w.publish();
  }, caller.id);
  await expect(dialog.getByRole('group', { name: '응답 필요' }).getByRole('option')).toContainText(
    sessionName(caller),
  );
  await expect(selected).toContainText(sessionName(second));
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual([['select', second.id]]);
});

test('Enter opens the row highlighted at opening, not a session that called since', async ({
  page,
}) => {
  const s = fixture();
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const [first, , third] = byActivity(s);
  const selected = dialog.getByRole('option', { selected: true });
  await expect(selected).toContainText(sessionName(first));
  // It calls, and with that is the one last active: the first choice of a list opened now.
  await page.evaluate((id) => {
    const w = window as any;
    const x = w.fixture.sessions.find((x: any) => x.id === id);
    Object.assign(x, { status: 'call', updatedAt: Date.now() + 1000 });
    w.publish();
  }, third.id);
  await expect(dialog.getByRole('group', { name: '응답 필요' }).getByRole('option')).toContainText(
    sessionName(third),
  );
  await expect(selected).toContainText(sessionName(first));
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual([['select', first.id]]);
});

test('Opened again, the quick switch starts on the session last active by then', async ({
  page,
}) => {
  const s = fixture();
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const [first, second] = byActivity(s);
  const selected = dialog.getByRole('option', { selected: true });
  await expect(selected).toContainText(sessionName(first));
  // As main does for the window it kept hidden: the office first, then the open.
  await page.evaluate((id) => {
    const w = window as any;
    w.fixture.sessions.find((x: any) => x.id === id).updatedAt = Date.now() + 1000;
    w.publish();
    w.reopen({ mode: 'row', tiny: false, termManager: false });
  }, second.id);
  await expect(selected).toContainText(sessionName(second));
});

test('A match highlighted in a search stays so while the office changes', async ({ page }) => {
  const s = fixture();
  const [a, b] = byActivity(s);
  a.alias = '찾기 하나';
  b.alias = '찾기 둘';
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  await dialog.getByRole('combobox').fill('찾기');
  const selected = dialog.getByRole('option', { selected: true });
  await expect(selected).toContainText('찾기 하나');
  await page.evaluate((id) => {
    const w = window as any;
    w.fixture.sessions.find((x: any) => x.id === id).updatedAt = Date.now() + 1000;
    w.publish();
  }, b.id);
  await expect(dialog.getByRole('option').first()).toContainText('찾기 둘');
  await expect(selected).toContainText('찾기 하나');
});

test('Another search chooses its first match anew, and so do its records as they arrive', async ({
  page,
}) => {
  const s = fixture();
  const [a, b] = byActivity(s);
  a.alias = '새 찾기 하나';
  b.alias = '새 찾기 둘';
  await open(page, s);
  // An old session the office no longer lists, found by its name, which matches better.
  await page.evaluate(
    (session) => {
      const w = window as any;
      w.office.search = async () => {
        while (!w.found) await new Promise((done) => setTimeout(done, 20));
        return [{ session, snippet: '', eventId: null }];
      };
    },
    { ...a, id: 'old', nativeId: 'old', alias: '찾기 옛날' },
  );
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const box = dialog.getByRole('combobox');
  const selected = dialog.getByRole('option', { selected: true });
  await box.fill('찾기');
  await page.keyboard.press('ArrowDown');
  await expect(selected).toContainText('찾기 둘');
  await box.fill('찾');
  await expect(selected).toContainText('찾기 하나');
  await box.fill('찾기');
  await expect(selected).toContainText('찾기 하나');
  await page.evaluate(() => ((window as any).found = true));
  await expect(dialog.getByRole('option').first()).toContainText('찾기 옛날');
  await expect(selected).toContainText('찾기 옛날');
});

test('↓ pressed the moment the list is drawn still moves the highlight, and Enter opens that one', async ({
  page,
}) => {
  await page.addInitScript(() => {
    /** Presses ↓ in the search box as soon as `ready` holds: before anything set up after drawing. */
    (window as any).pressWhen = (ready: () => boolean) => {
      const watch = new MutationObserver(() => {
        if (!ready()) return;
        watch.disconnect();
        const box = document.querySelector('[role="combobox"]')!;
        (window as any).inBox = document.activeElement === box;
        box.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
        );
      });
      watch.observe(document, { childList: true, subtree: true });
    };
    (window as any).pressWhen(() => !!document.querySelector('[role="option"]'));
  });
  const s = fixture();
  const [, second, third, fourth] = byActivity(s);
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const selected = dialog.getByRole('option', { selected: true });
  await expect(dialog.getByRole('option').first()).toBeVisible();
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as any).inBox)).toBe(true);
  await expect(selected).toContainText(sessionName(second));
  // Again as the office changes: the highlighted one is gone, the first is chosen anew, then ↓.
  await page.evaluate((id) => {
    const w = window as any;
    const before = document.querySelectorAll('[role="option"]').length;
    w.pressWhen(() => document.querySelectorAll('[role="option"]').length < before);
    w.fixture.sessions = w.fixture.sessions.filter((x: any) => x.id !== id);
    w.publish();
  }, second.id);
  await expect(selected).toContainText(sessionName(third));
  await page.waitForTimeout(200);
  await expect(selected).toContainText(sessionName(third));
  await page.keyboard.press('ArrowDown');
  await expect(selected).toContainText(sessionName(fourth));
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual([['select', fourth.id]]);
});

test('The highlighted colleague stays so when another of its runs speaks for it', async ({
  page,
}) => {
  const s = fixture();
  const [first, second] = byActivity(s);
  // A persona: its runs are one colleague, shown for the latest of them. The new run is not the
  // first in the list: a highlight that lost its row would go there.
  second.actor = { id: 'openclaw:persona', name: '페르소나', source: 'fixture' };
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const selected = dialog.getByRole('option', { selected: true });
  await expect(selected).toContainText(sessionName(first));
  await page.keyboard.press('ArrowDown');
  await expect(selected).toContainText('페르소나');
  await page.evaluate(
    ({ id, at }) => {
      const w = window as any;
      const run = w.fixture.sessions.find((x: any) => x.id === id);
      const next = { ...run, id: 'run-new', nativeId: 'run-new', title: '새 실행', updatedAt: at };
      w.fixture.sessions.push(next);
      w.publish();
    },
    { id: second.id, at: first.updatedAt - 1000 },
  );
  await expect(dialog.getByRole('option').first()).toContainText(sessionName(first));
  await page.waitForTimeout(200);
  await expect(selected).toContainText('페르소나');
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual([['select', 'run-new']]);
});

test('Those waiting on another computer or left in the lounge overnight are in the group too', async ({
  page,
}) => {
  const s = fixture();
  const { calling } = waiting(s, 2);
  calling[0].remote = {
    ...calling[0].remote,
    officeId: 'office-b',
    label: 'Office B',
  } as Session['remote'];
  away(s, calling[1], 'waiting', Date.now() - 14 * 3600_000);
  await page.setViewportSize(QUICK_SWITCH_SIZE);
  // The shortcut found nobody a moment ago: what the page has now counts.
  await open(page, s, { nobody: true });
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const top = dialog.getByRole('group', { name: '응답 필요' }).getByRole('option');
  await expect(top).toHaveText(names(calling));
  await expect(dialog.locator('.palette-note')).toHaveCount(0);
  await shots(page, 'lounge-remote');
});

for (const how of ['hidden', 'archived'] as const)
  test(`"Nobody waits" is never said above a row that waits: the one ${how} is named as such`, async ({
    page,
  }) => {
    const s = fixture();
    const { calling } = waiting(s, 1);
    if (how === 'hidden') calling[0].hiddenAt = Date.now();
    else away(s, calling[0], 'archive', Date.now() - 8 * 86400_000);
    await page.setViewportSize(QUICK_SWITCH_SIZE);
    await open(page, s, { nobody: true });
    const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
    // The shortcut does not go there, so neither does the group: the row keeps its mark.
    await expect(dialog.getByRole('group', { name: '응답 필요' })).toHaveCount(0);
    await expect(
      dialog.getByRole('option').filter({ hasText: sessionName(calling[0]) }),
    ).toContainText('나를 기다려요');
    await expect(dialog.locator('.palette-note')).toHaveText(
      '가리거나 보관한 동료만 기다리고 있어요.',
    );
    await expect(dialog).not.toContainText('지금 기다리는 동료가 없어요.');
    await shots(page, `nobody-but-${how}`);
  });

test('A search in the quick switch has no waiting group: the matches, best first', async ({
  page,
}) => {
  const s = fixture();
  const { calling } = waiting(s, 2);
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  await expect(dialog.getByRole('group', { name: '응답 필요' })).toBeVisible();
  await page.getByRole('combobox').fill(sessionName(calling[1]));
  await expect(dialog.getByRole('group', { name: '응답 필요' })).toHaveCount(0);
  const found = dialog.getByRole('group', { name: '동료' }).getByRole('option').first();
  await expect(found).toContainText(sessionName(calling[1]));
  await expect(found).toHaveAttribute('aria-selected', 'true');
});

test('Opened by next to-do with nobody waiting, the quick switch says so until someone does', async ({
  page,
}) => {
  const s = fixture();
  await page.setViewportSize(QUICK_SWITCH_SIZE);
  await open(page, s, { nobody: true });
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const note = dialog.getByText('지금 기다리는 동료가 없어요.');
  await expect(note).toBeVisible();
  // The list is the usual one, the last session chosen; a search puts the line away.
  await expect(dialog.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox')).toHaveAccessibleDescription(
    '지금 기다리는 동료가 없어요.',
  );
  await shots(page, 'nobody');
  await page.getByRole('combobox').fill('설정');
  await expect(note).toHaveCount(0);
  await page.getByRole('combobox').fill('');
  await expect(note).toBeVisible();
  await page.evaluate((id) => {
    const w = window as any;
    w.fixture.sessions.find((x: any) => x.id === id).status = 'call';
    w.publish();
  }, s.sessions[0].id);
  await expect(dialog.getByRole('group', { name: '응답 필요' })).toBeVisible();
  await expect(note).toHaveCount(0);
  // Opened the usual way afterwards: nothing said, whoever waits.
  await page.evaluate((id) => {
    const w = window as any;
    w.fixture.sessions.find((x: any) => x.id === id).status = 'idle';
    w.publish();
  }, s.sessions[0].id);
  await expect(note).toBeVisible();
  await page.evaluate(() =>
    (window as any).reopen({ mode: 'row', tiny: false, termManager: false, nobody: false }),
  );
  await expect(dialog.getByRole('group', { name: '최근 세션' })).toBeVisible();
  await expect(note).toHaveCount(0);
});

test('The waiting group hides names with the screen content', async ({ page }) => {
  const s = fixture();
  const { calling } = waiting(s, 2);
  s.preferences.privacy = true;
  await open(page, s);
  const dialog = page.getByRole('dialog', { name: '빠른 세션 전환' });
  const top = dialog.getByRole('group', { name: '응답 필요' }).getByRole('option');
  await expect(top).toHaveCount(2);
  for (const x of s.sessions) await expect(dialog).not.toContainText(sessionName(x));
  await expect(top.first()).toContainText('내용 숨김');
  await shots(page, 'private');
  expect(calling).toHaveLength(2);
});

test('The quick switch finds the next to-do command', async ({ page }) => {
  await open(page, fixture());
  await page.getByRole('combobox').fill('다음 할 일');
  const command = page
    .getByRole('group', { name: '이동 · 설정' })
    .getByRole('option', { name: /다음 할 일/ });
  await command.click();
  await expect.poll(() => calls(page)).toEqual([['command', 'next-todo']]);
});

test('Enter twice on the next to-do command runs it once; refused, the list is used again', async ({
  page,
}) => {
  await open(page, fixture());
  await page.evaluate(() => {
    const w = window as any;
    w.office.quickSwitch.command = (id: string) =>
      new Promise((_, reject) => {
        w.calls.push(['command', id]);
        w.refuse = () => reject(new Error('안 돼요'));
      });
  });
  const box = page.getByRole('combobox');
  await box.fill('다음 할 일');
  await expect(page.getByRole('option', { selected: true })).toContainText('다음 할 일');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(box).toHaveAttribute('readonly', '');
  expect(await calls(page)).toEqual([['command', 'next-todo']]);
  await page.evaluate(() => (window as any).refuse());
  await expect(page.getByText('안 돼요')).toBeVisible();
  await expect(box).not.toHaveAttribute('readonly', '');
  await page.keyboard.press('Enter');
  expect(await calls(page)).toHaveLength(2);
});

test.describe('in English', () => {
  test.use({ locale: 'en-US' });
  test('Quick switch says who waits, narrow too', async ({ page }) => {
    const s = fixture();
    s.preferences.locale = 'en';
    waiting(s, 2);
    await page.setViewportSize({ width: 420, height: 460 });
    await open(page, s, { nobody: true });
    const dialog = page.getByRole('dialog', { name: 'Quick switch' });
    await expect(dialog.getByRole('group', { name: 'Needs your reply' })).toBeVisible();
    await expect(dialog.getByText('No one is waiting for you now.')).toHaveCount(0);
    await shots(page, 'calling-en-narrow');
  });

  test('Quick switch says that only hidden ones wait, narrow too', async ({ page }) => {
    const s = fixture();
    s.preferences.locale = 'en';
    waiting(s, 1).calling[0].hiddenAt = Date.now();
    await page.setViewportSize({ width: 420, height: 460 });
    await open(page, s, { nobody: true });
    await expect(page.locator('.palette-note')).toHaveText(
      'Only teammates you hid or archived are waiting.',
    );
    await shots(page, 'nobody-but-hidden-en-narrow');
  });
});
