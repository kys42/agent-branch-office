import { test, expect } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

test('Usage dock preserves office, shows demo limits, closes and masks account data', async ({
  page,
}) => {
  await page.goto('/?demo');
  await page.getByRole('button', { name: '사용량 열기' }).click();
  const dock = page.getByRole('complementary', { name: '사용량과 잔여 한도' });
  await expect(dock).toBeVisible();
  await expect(dock).toContainText('73% 남음');
  await expect(page.getByRole('region', { name: '픽셀 사무실' })).toBeVisible();
  await page.getByRole('button', { name: '화면 내용 숨기기' }).click();
  await expect(dock).toContainText('화면 내용 숨기기가 켜져');
  await expect(dock).not.toContainText('% 남음');
  await page.getByRole('button', { name: '사용량 닫기' }).click();
  await expect(dock).not.toBeVisible();
});

test('Focus and incoming paperwork follow normalized observations; details show accumulated cost and actual worktree', async ({
  page,
}) => {
  const snapshot = demoSnapshot();
  snapshot.sessions = snapshot.sessions.slice(0, 1);
  snapshot.notices = [];
  const s = snapshot.sessions[0];
  s.status = 'work';
  s.observedStatus = 'work';
  s.runtime = { phase: 'working', at: Date.now(), evidence: 'observed', reason: 'fixture' };
  s.updatedAt = Date.now();
  s.taskStartedAt = Date.now() - 16 * 60_000;
  s.events = [];
  s.cost = {
    usd: 12.34,
    priced: 8,
    unpriced: 1,
    tokens: 123456,
    since: Date.now() - 86400_000,
    rateVersion: 'fixture',
  };
  s.workingLocation = { path: '/demo/feature-office', at: Date.now(), source: 'tool-workdir' };
  s.workspace = {
    key: 'git:demo',
    name: 'agent-office',
    root: '/demo/main',
    worktree: '/demo/feature-office',
    evidence: 'git-common-dir',
    locationSource: s.workingLocation,
    git: { branch: 'feat/office', commit: 'abcd', state: 'branch', observedAt: Date.now() },
  };
  await page.addInitScript((value) => {
    const w = window as any;
    w.fixture = value;
    w.office = {
      snapshot: async () => structuredClone(w.fixture),
      detail: async () => structuredClone(w.fixture.sessions[0]),
      visit: async () => structuredClone(w.fixture),
      artifacts: async () => [],
      subscribe: (cb: any) => {
        w.publish = cb;
        return () => {};
      },
      notices: async () => structuredClone(w.fixture),
    };
  }, snapshot);
  await page.goto('/');
  await expect(page.locator('.focus-level-2')).toBeVisible();
  await expect(page.locator('.working-beacon')).toContainText('몰입 중');
  await page.evaluate(() => {
    const w = window as any;
    const at = Date.now();
    w.fixture.notices = [
      {
        id: 'older-request',
        sessionId: w.fixture.sessions[0].id,
        eventId: 'req0',
        kind: 'request',
        text: '이전 요청은 앞에 나오면 안 돼요.',
        at: at - 20000,
        receivedAt: at - 20000,
        version: 'v0',
        seenAt: null,
        dismissedAt: null,
        resolvedAt: null,
        bootstrap: false,
      },
      {
        id: 'new-request',
        sessionId: w.fixture.sessions[0].id,
        eventId: 'req1',
        kind: 'request',
        text: '서류에 담긴 새로운 요청입니다.',
        at,
        receivedAt: at,
        version: 'v1',
        seenAt: null,
        dismissedAt: null,
        resolvedAt: null,
        bootstrap: false,
      },
    ];
    w.fixture.sessions[0].taskStartedAt = at;
    w.publish(structuredClone(w.fixture));
  });
  await expect(page.locator('.arrival-burst')).toBeVisible();
  await expect(page.locator('.speech-bubble')).toContainText('서류에 담긴 새로운 요청');
  await expect(page.locator('.focus-level-2')).toHaveCount(0);
  await page.locator('.office-pet').click();
  await page.getByRole('tab', { name: '작업 정보' }).click();
  const info = page.locator('.card-info');
  const cost = info.locator('.info-row').filter({ hasText: '이 동료가 쌓은 작업량' });
  await expect(cost).toContainText('$12.34');
  // The panel's long disclaimer ('실제 청구액이 아니에요') is gone; the card keeps a short basis note.
  await expect(info).toContainText('관측 누적 · API 기본 요금 환산');
  const working = info.locator('.info-row').filter({ hasText: '최근 실제 작업 위치' });
  await expect(working.locator('code')).toHaveAttribute('title', '/demo/feature-office');
  await expect(info.locator('.info-row').filter({ hasText: '브랜치' })).toContainText(
    'feat/office',
  );
  await expect(page.locator('.desk-branch')).toContainText('feat/office');
});

test('Small screen usage controls and panel remain usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?demo');
  await page.getByRole('button', { name: '사용량 열기' }).click();
  await expect(page.getByRole('complementary', { name: '사용량과 잔여 한도' })).toBeVisible();
  await expect(page.getByRole('button', { name: '사용량 닫기' })).toBeInViewport();
});

test('Session ranking is on by default, shows shares for the selected provider and opens the session', async ({
  page,
}) => {
  const calls: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/rpc')) calls.push(req.postDataJSON()?.method);
  });
  await page.goto('/?demo');
  const crown = page.locator('.app-header').getByRole('button', { name: '오늘의 열일 순위' });
  const usageButton = page.getByRole('button', { name: '사용량 열기' });
  await expect(crown).toBeInViewport();
  await crown.click();
  await expect(page.getByRole('complementary', { name: '오늘의 열일 순위' })).toBeFocused();
  await expect(page.getByRole('region', { name: '픽셀 사무실' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(crown).toBeFocused();
  await usageButton.click();
  await expect(page.locator('.usage-ranking')).toHaveCount(0);
  await crown.click();
  await expect(page.getByRole('complementary', { name: '사용량과 잔여 한도' })).toHaveCount(0);
  await page.getByRole('button', { name: '열일 순위 닫기' }).click();
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await page.getByRole('tab', { name: '사무실', exact: true }).click();
  const toggle = page.getByRole('switch', { name: '오늘의 열일 순위' });
  await expect(toggle).toBeChecked();
  await crown.click();
  const ranking = page.locator('.usage-ranking');
  await expect(ranking.getByRole('heading')).toHaveText('오늘의 열일 순위');
  await ranking.getByLabel('집계 기간').selectOption('7d');
  const podium = ranking.locator('.ranking-podium');
  await expect(podium.getByRole('listitem')).toHaveCount(3);
  await expect(podium.locator('.sprite-window')).toHaveCount(3);
  const places = await podium.locator('.ranking-step').evaluateAll((steps) =>
    steps.map((step) => ({
      x: step.getBoundingClientRect().x,
      y: step.getBoundingClientRect().y,
    })),
  );
  expect(places[1].x).toBeLessThan(places[0].x);
  expect(places[0].x).toBeLessThan(places[2].x);
  expect(places[0].y).toBeLessThan(places[1].y);
  expect(places[1].y).toBeLessThan(places[2].y);
  await expect(ranking.locator('li')).toHaveCount(5);
  await ranking.getByRole('button', { name: '전체 7개 세션 보기' }).click();
  await expect(ranking.locator('li')).toHaveCount(7);
  await ranking.getByLabel('도구 필터').selectOption('codex');
  await expect(ranking.locator('li')).toHaveCount(3);
  await expect(ranking.locator('.ranking-total')).toContainText('59,500 토큰');
  // 23,100 / (23,100 + 20,300 + 16,100) = 38.8%, including every matching row.
  await expect(ranking.locator('li').first().locator('.ranking-amount')).toHaveText('2.3만 토큰');
  await ranking.locator('li').first().getByRole('button').focus();
  const detail = ranking.getByRole('tooltip');
  await expect(detail).toContainText('23,100 토큰');
  await expect(detail.locator('dd')).toHaveText(['11,200', '3,500', '8,400', '0']);
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(ranking.locator('li').first()).toContainText('38.8%');
  await ranking.getByRole('button', { name: '비용순' }).click();
  await ranking.getByLabel('도구 필터').selectOption('openclaw');
  await expect(ranking.locator('.ranking-unpriced')).toContainText('1건');
  await expect(ranking).toContainText('비용을 추정할 수 있는 요청이 없어요');
  await expect(ranking.locator('li')).toHaveCount(0);
  await ranking.getByRole('button', { name: '토큰순' }).click();
  await expect(ranking.locator('li').first()).toContainText('100%');
  await page.getByRole('button', { name: '화면 내용 숨기기', exact: true }).click();
  await expect(ranking).toHaveCount(0);
  await expect(crown).toHaveCount(0);
  await page.getByRole('button', { name: '내용 다시 보기' }).click();
  await expect(crown).toHaveAttribute('aria-expanded', 'false');
  await crown.click();
  await ranking.getByLabel('집계 기간').selectOption('7d');
  await ranking.locator('li').first().getByRole('button').click();
  await expect(ranking).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '작업 정보' })).toBeVisible();
  await crown.click();
  await toggle.click();
  await expect(crown).toHaveCount(0);
  await usageButton.click();
  await expect(ranking).toHaveCount(0);
  expect(calls).not.toContain('sessionUsage');
});

test('Main office rankings price recorded usage and identify the helper and its parent', async ({
  page,
}) => {
  const snap = demoSnapshot();
  const child = snap.sessions[1];
  const parent = snap.sessions[4];
  child.relation = {
    kind: 'subagent',
    parentNativeId: parent.nativeId,
    source: 'fixture',
    role: 'reviewer',
  };
  child.project = 'client-web';
  parent.alias = 'API 리팩터링';
  await page.addInitScript(
    ({ snap, child, parent }) => {
      (window as any).office = {
        snapshot: async () => snap,
        sessionUsage: async () => ({
          [child]: {
            input: 22,
            output: 11,
            cacheRead: 15,
            cacheWrite: 7,
            total: 55,
            usd: 0.25,
            unpriced: 0,
          },
          [parent]: {
            input: 12,
            output: 20,
            cacheRead: 10,
            cacheWrite: 3,
            total: 45,
            usd: 0.75,
            unpriced: 1,
          },
        }),
        subscribe: () => () => {},
      };
    },
    { snap, child: child.id, parent: parent.id },
  );
  await page.goto('/');
  await page.getByRole('button', { name: '오늘의 열일 순위' }).click();
  const ranking = page.getByRole('complementary', { name: '오늘의 열일 순위' });
  const winner = ranking.locator('[data-rank="1"] button');
  await expect(winner).toContainText('서브');
  await expect(winner).toContainText('client-web');
  await winner.hover();
  const tip = ranking.getByRole('tooltip');
  await expect(tip).toContainText('서브에이전트 · reviewer');
  await expect(tip).toContainText('부모 작업 · API 리팩터링');
  await expect(tip.locator('dd')).toHaveText(['22', '11', '15', '7']);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await ranking.getByRole('button', { name: '비용순' }).click();
  await expect(winner).toContainText('API 리팩터링');
  await expect(winner).toContainText('75%');
  await expect(winner).toContainText('일부 추정');
  await expect(ranking.locator('.ranking-total')).toContainText('$1.00');
});

test.describe('Small main window ranking', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('The crown reveals touch details and a second tap opens the session in the window', async ({
    page,
  }) => {
    await page.goto('/?demo');
    const crown = page.getByRole('button', { name: '오늘의 열일 순위' });
    await expect(crown).toBeInViewport();
    await crown.tap();
    const panel = page.getByRole('complementary', { name: '오늘의 열일 순위' });
    const winner = panel.locator('[data-rank="1"] button');
    await winner.tap();
    await expect(panel.getByRole('tooltip')).toContainText('한 번 더');
    await winner.tap();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('tab', { name: '작업 정보' })).toBeVisible();
  });
});
