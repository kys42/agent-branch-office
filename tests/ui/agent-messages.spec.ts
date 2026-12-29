import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

// Messages other agents sent this session: a bubble of their own, never the person's request.
const LONG = '검토한 내용입니다. '.repeat(60);

async function office(page: Page) {
  await page.setViewportSize({ width: 480, height: 760 });
  const snapshot = demoSnapshot();
  const s = snapshot.sessions[0];
  const at = Date.now() - 60_000;
  const e = { sourceRef: 'fixture' };
  s.partial = false;
  s.events = [
    { ...e, id: 'mine', at, kind: 'user', text: '패널 단축키를 고쳐 줘' },
    { ...e, id: 'said', at: at + 1000, kind: 'assistant', phase: 'final', text: '맡겨 두었어요.' },
    {
      ...e,
      id: 'summary',
      at: at + 2000,
      kind: 'agent',
      text: `PR 준비 완료\n\n${LONG}`,
      agent: { from: 'reviewer', lead: 'PR 준비 완료' },
    },
    {
      ...e,
      id: 'idle',
      at: at + 3000,
      kind: 'agent',
      text: 'API 오류 (529)\n\n키 처리까지 끝냈어요.',
      agent: { from: 'panel-keys', lead: 'API 오류 (529)', idle: 'failed' },
    },
  ];
  snapshot.notices = [];
  await page.addInitScript((snapshot) => {
    const w = window as any;
    w.office = {
      snapshot: async () => structuredClone(snapshot),
      detail: async (id: string) => structuredClone(snapshot.sessions.find((s) => s.id === id)),
      visit: async () => structuredClone(snapshot),
      artifacts: async () => [],
      terminals: async () => ({}),
      subscribe: () => () => {},
      onCard: (cb: any) => {
        setTimeout(() => cb({ id: snapshot.sessions[0].id }), 20);
        return () => {};
      },
      card: async () => {},
      inspectDraft: async () => null,
    };
  }, snapshot);
  await page.goto('/#card');
  await expect(page.locator('[data-event-id="idle"]')).toBeVisible();
}

for (const scheme of ['light', 'dark'] as const)
  test(`an agent message has its own bubble, label and line (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await office(page);
    const idle = page.locator('[data-event-id="idle"]');
    await expect(idle.locator('.message-meta b')).toHaveText('에이전트 메시지 · panel-keys');
    await expect(idle.locator('.message-agent-line')).toHaveText(
      'panel-keys · 실패해서 멈춤 · API 오류 (529)',
    );
    await expect(idle.locator('.message-text')).toContainText('키 처리까지 끝냈어요.');
    await expect(idle).not.toHaveClass(/message-user/);
    const look = (id: string) =>
      page.locator(`[data-event-id="${id}"] .message-bubble`).evaluate((el) => {
        const c = getComputedStyle(el);
        return `${c.backgroundColor} ${c.borderTopStyle}`;
      });
    const [agent, mine, said] = [await look('idle'), await look('mine'), await look('said')];
    expect(agent).not.toBe(mine);
    expect(agent).not.toBe(said);
    if (process.env.AGENT_SHOTS)
      await page.screenshot({ path: `${process.env.AGENT_SHOTS}/agent-messages-${scheme}.png` });
  });

test('an agent message folds, and the request filter leaves it out', async ({ page }) => {
  await office(page);
  const summary = page.locator('[data-event-id="summary"]');
  await expect(summary.locator('.message-agent-line')).toHaveText('PR 준비 완료');
  const more = summary.locator('.message-expand');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page
    .locator('.inspector-card')
    .getByRole('button', { name: /필터|대화 종류/ })
    .first()
    .click();
  const filters = page.locator('.conversation-filters');
  await expect(filters.getByRole('button', { name: /내 요청/ })).toHaveText(/1$/);
  await expect(filters.getByRole('button', { name: /에이전트 메시지/ })).toHaveText(/2$/);
  await filters.getByRole('button', { name: /내 요청/ }).click();
  await expect(page.locator('.conversation-message')).toHaveCount(1);
  await expect(page.locator('.conversation-message')).toContainText('패널 단축키를 고쳐 줘');
  await filters.getByRole('button', { name: /에이전트 메시지/ }).click();
  await expect(page.locator('.conversation-message.message-agent')).toHaveCount(2);
});
