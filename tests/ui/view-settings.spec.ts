import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { OfficeNotice, Preferences, Snapshot, ViewSettings } from '../../src/shared/types';
import { goPage, officeSettings, pane, unfold } from './settings-office';

// #324: Settings › 화면별 표시 — one page per screen with a live preview, the main choices
// up front and the rest under 고급. Every choice defaults to the look from before.

/**
 * Three colleagues of one person: run-0 works on `feat/login` with an unread final reply, run-1
 * calls the person, run-2 works in another project. The desktop bridge saves preferences like
 * the service (views merge mode by mode) and pushes the new snapshot back.
 */
function office(prefs: Partial<Preferences> = {}): Snapshot {
  const snapshot = demoSnapshot();
  const template = snapshot.sessions[0];
  const base = snapshot.notices![0];
  const now = Date.now();
  snapshot.sessions = [0, 1, 2].map((i) => ({
    ...template,
    id: `run-${i}`,
    nativeId: `run-${i}`,
    alias: `동료 ${i}`,
    title: `업무 ${i}`,
    project: i < 2 ? 'team-a' : 'team-b',
    cwd: i < 2 ? '/tmp/team-a' : '/tmp/team-b',
    workspace: undefined,
    area: undefined,
    branch: 'feat/login',
    officeSeat: i,
    status: i === 1 ? 'call' : 'work',
    updatedAt: now,
    taskStartedAt: now - 40 * 60_000,
    events: [
      {
        ...template.events[0],
        id: `said-${i}`,
        kind: 'assistant' as const,
        text: `답변 ${i}`,
        phase: 'final' as const,
        at: now - 60_000,
      },
    ],
    actor: undefined,
    origin: undefined,
    relation: undefined,
    parentId: null,
  }));
  const notice = (id: string, sessionId: string, patch: Partial<OfficeNotice> = {}) => ({
    ...base,
    id,
    sessionId,
    eventId: id,
    kind: 'reply' as const,
    phase: 'final' as const,
    text: `${id} 결과`,
    at: now - 60_000,
    receivedAt: now - 60_000,
    version: 'v1',
    seenAt: null,
    viewedAt: null,
    dismissedAt: null,
    resolvedAt: null,
    bootstrap: false,
    ...patch,
  });
  snapshot.notices = [
    notice('final-0', 'run-0'),
    notice('call-1', 'run-1', { kind: 'attention', phase: undefined, at: now - 30_000 }),
  ];
  snapshot.preferences = { ...snapshot.preferences, privacy: false, locale: 'ko', ...prefs };
  return snapshot;
}

async function bridge(page: Page, snapshot: Snapshot, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((s) => {
    const w = window as any;
    w.fixture = s;
    w.saved = [];
    w.opens = [];
    w.listeners = [];
    w.dockCalls = [];
    w.publish = () => {
      w.fixture = { ...w.fixture, version: (w.fixture.version ?? 0) + 1 };
      for (const cb of w.listeners) cb(structuredClone(w.fixture));
    };
    w.office = {
      snapshot: async () => structuredClone(w.fixture),
      detail: async (id: string) =>
        structuredClone(w.fixture.sessions.find((x: any) => x.id === id)),
      visit: async () => structuredClone(w.fixture),
      artifacts: async () => [],
      terminals: async () => ({}),
      subscribe: (cb: any) => {
        w.listeners.push(cb);
        return () => {};
      },
      preferences: async (p: any) => {
        w.saved.push(p);
        // A slow office: the answer comes back after the next click.
        if (w.slow) await new Promise((r) => setTimeout(r, 400));
        const prior = w.fixture.preferences.views ?? {};
        const views = p.views ? { ...prior } : undefined;
        for (const mode of Object.keys(p.views ?? {}))
          views[mode] = { ...prior[mode], ...p.views[mode] };
        w.fixture.preferences = { ...w.fixture.preferences, ...p, ...(views ? { views } : {}) };
        w.publish();
        return structuredClone(w.fixture);
      },
      notices: async () => structuredClone(w.fixture),
      card: async (action: string, target: any) => {
        if (action === 'open') w.opens.push(target.id);
      },
      window: async () => {},
      settings: { open: async () => {}, onOpen: () => () => {} },
      dock: async (action: string) => {
        w.dockCalls.push(action);
      },
      onDock: () => () => {},
    };
  }, snapshot);
}

const saved = (page: Page) => page.evaluate(() => (window as any).saved as Partial<Preferences>[]);
/** Each screen has its own page: the name of the page, and its preview. */
const MODES = {
  '데스크 펫': 'pet',
  '사무실 줄·바닥': 'dock',
  쪼꼬미: 'tiny',
  '큰 사무실': 'office',
};
const preview = (page: Page, name: string) =>
  pane(page).getByRole('img', { name: `${name} 미리보기` });
const toggle = (page: Page, name: string) => pane(page).getByRole('switch', { name, exact: true });

async function openLook(page: Page) {
  await page.goto('/?lang=ko');
  await officeSettings(page, 'views');
}

test('four screens, each with a page: a preview, the main choices, the rest under 고급', async ({
  page,
}) => {
  await bridge(page, office());
  await openLook(page);
  await expect(pane(page).locator('[data-settings-page]')).toHaveCount(4);
  const drawn = {
    pet: '.desk-pet',
    dock: '.desk-row:not(.is-tiny)',
    tiny: '.desk-row.is-tiny',
    office: '.office-card',
  } as const;
  const parts = {
    pet: ['숫자 알약', '쓰다듬기'],
    dock: ['읽은 답변 말풍선 접기', '브랜치 이름표'],
    tiny: ['쪼꼬미 이름표 보이기', '책상 효과'],
    office: ['브랜치 이름표', '서류 더미'],
  } as const;
  for (const [name, mode] of Object.entries(MODES) as [string, keyof typeof drawn][]) {
    await goPage(page, `views/${mode}`);
    // The preview draws the real screen, from the person's own colleagues.
    await expect(preview(page, name)).toBeVisible();
    await expect(preview(page, name).locator(drawn[mode])).toHaveCount(1);
    // Nothing in a preview takes focus or clicks.
    await expect(preview(page, name).locator('[inert]')).toHaveCount(1);
    const [main, fine] = parts[mode];
    await expect(toggle(page, main)).toBeVisible();
    await expect(toggle(page, fine)).toBeHidden();
    await unfold(page);
    await expect(toggle(page, fine)).toBeVisible();
    // Every switch starts on: the look from before.
    for (const sw of await pane(page).getByRole('switch').all())
      await expect(sw).toHaveAttribute('aria-checked', 'true');
  }
  await goPage(page, 'views/dock');
  await expect(preview(page, '사무실 줄·바닥').getByText('동료 0')).toHaveCount(1);
  await goPage(page, 'views/pet');
  await expect(
    pane(page).getByRole('group', { name: '셀 항목' }).locator('button[aria-pressed]'),
  ).toHaveText(['나를 기다려요', '확인할 결과', '일하는 중', '대기 중']);
  expect(await saved(page)).toEqual([]);
});

test('a choice saves, and the preview follows it at once', async ({ page }) => {
  await bridge(page, office());
  await openLook(page);
  await goPage(page, 'views/office');
  await expect(preview(page, '큰 사무실').locator('.desk-branch')).toHaveCount(3);
  await toggle(page, '브랜치 이름표').click();
  await expect(preview(page, '큰 사무실').locator('.desk-branch')).toHaveCount(0);
  await expect(toggle(page, '브랜치 이름표')).toHaveAttribute('aria-checked', 'false');

  // The row keeps its own choice.
  await goPage(page, 'views/dock');
  await unfold(page);
  await expect(preview(page, '사무실 줄·바닥').locator('.desk-branch')).toHaveCount(3);
  await toggle(page, '브랜치 이름표').click();
  await expect(preview(page, '사무실 줄·바닥').locator('.desk-branch')).toHaveCount(0);

  await goPage(page, 'views/pet');
  await unfold(page);
  const petBox = preview(page, '데스크 펫');
  await expect(petBox.locator('.dock-pet-tally')).toHaveCount(1);
  await toggle(page, '숫자 알약').click();
  await expect(petBox.locator('.dock-pet-tally')).toHaveCount(0);
  await expect(petBox.locator('.dock-pet-pill')).toHaveCount(1);
  await toggle(page, '숫자 알약').click();
  await expect(petBox.locator('.dock-pet-tally .tally-working')).toHaveCount(1);
  await pane(page)
    .getByRole('group', { name: '셀 항목' })
    .getByRole('button', { name: '일하는 중' })
    .click();
  await expect(petBox.locator('.dock-pet-tally .tally-working')).toHaveCount(0);
  await expect(petBox.locator('.dock-pet-tally .tally-attention')).toHaveCount(1);
  await pane(page).getByRole('button', { name: '항상', exact: true }).click();
  await expect(petBox.locator('.dock-pet-name')).toHaveCount(1);
  await toggle(page, '쓰다듬기').click();
  await expect(petBox.locator('.desk-pet.no-petting')).toHaveCount(1);

  // The row's and tiny's pills count like the pet, the pet's groups included (one choice for
  // every pill: '일하는 중' was just left out); off, the old summary comes back.
  await goPage(page, 'views/dock');
  const dockBox = preview(page, '사무실 줄·바닥');
  await expect(dockBox.locator('.dock-pill .tally-attention')).toHaveCount(1);
  await expect(dockBox.locator('.dock-pill .tally-working')).toHaveCount(0);
  await toggle(page, '숫자 알약').click();
  await expect(dockBox.locator('.dock-pill .tally-pill')).toHaveCount(0);
  await expect(dockBox.locator('.desk-row-summary')).toContainText('3명');
  await goPage(page, 'views/tiny');
  await unfold(page);
  await toggle(page, '책상 효과').click();
  const tinyBox = preview(page, '쪼꼬미');
  await expect(tinyBox.locator('.dock-pill .tally-attention')).toHaveCount(1);
  await toggle(page, '숫자 알약').click();
  await expect(tinyBox.locator('.dock-pill .tally-pill')).toHaveCount(0);
  await expect(tinyBox.locator('.desk-row-summary')).toContainText('3');

  // Each click saved its screen's whole choice, so what is stored is everything just picked.
  expect(await saved(page)).toHaveLength(10);
  expect(await page.evaluate(() => (window as any).fixture.preferences.views)).toEqual({
    office: { branch: false },
    dock: { branch: false, tally: false },
    pet: {
      tally: true,
      tallyGroups: ['attention', 'results', 'standby'],
      name: 'always',
      petting: false,
    },
    tiny: { effects: false, tally: false },
  });
});

const chosen: ViewSettings = {
  pet: { tally: false, name: 'never', petting: false, turnEffect: false },
  dock: {
    branch: false,
    papers: false,
    beacon: false,
    focus: false,
    hideRead: false,
    tally: false,
  },
  tiny: { effects: false, tally: false },
  office: { branch: false, papers: false, beacon: false, focus: false },
};

test('the real dock and big office follow the saved choices; unset they look as before', async ({
  page,
}) => {
  // As before: branch tags, working lights and the numbers pill.
  await bridge(page, office());
  await page.goto('/?lang=ko#mini=row');
  await expect(page.locator('.desk-row .desk-branch')).toHaveCount(3);
  await expect(page.locator('.desk-row .working-beacon').first()).toBeAttached();
  await expect(page.locator('.dock-pill .tally-pill')).toHaveCount(1);
  await page.goto('/?lang=ko&pet#mini');
  await expect(page.locator('.dock-pet-tally')).toHaveCount(1);
  await expect(page.locator('.desk-pet.no-petting')).toHaveCount(0);
  await page.goto('/?lang=ko');
  await expect(page.locator('.office-card .desk-branch')).toHaveCount(3);
});

test('the real dock and big office drop what was turned off', async ({ page }) => {
  await bridge(page, office({ views: chosen }));
  await page.goto('/?lang=ko#mini=row');
  await expect(page.locator('.desk-row .desk-station')).toHaveCount(3);
  await expect(page.locator('.desk-row .desk-branch')).toHaveCount(0);
  await expect(page.locator('.desk-row .working-beacon')).toHaveCount(0);
  await expect(page.locator('.desk-row .paper-pile')).toHaveCount(0);
  await expect(page.locator('.desk-row .focus-fx')).toHaveCount(0);
  await expect(page.locator('.dock-pill .tally-pill')).toHaveCount(0);
  await expect(page.locator('.dock-pill .desk-row-summary')).toContainText('3명');
  await page.goto('/?lang=ko&pet#mini');
  await expect(page.locator('.desk-pet')).toBeVisible();
  await expect(page.locator('.dock-pet-tally')).toHaveCount(0);
  await expect(page.locator('.dock-pet-pill')).toHaveCount(1);
  await expect(page.locator('.desk-pet.no-petting')).toHaveCount(1);
  await page.locator('.desk-pet').hover();
  await expect(page.locator('.dock-pet-name')).toHaveCount(0);
  await page.goto('/?lang=ko');
  await expect(page.locator('.office-card .desk-station')).toHaveCount(3);
  await expect(page.locator('.office-card .desk-branch')).toHaveCount(0);
  await expect(page.locator('.office-card .working-beacon')).toHaveCount(0);
  await expect(page.locator('.office-card .paper-pile')).toHaveCount(0);
  await expect(page.locator('.office-card .focus-fx')).toHaveCount(0);
});

test('screen sharing masks the names in the previews too', async ({ page }) => {
  await bridge(page, office({ privacy: true }));
  await openLook(page);
  for (const name of ['사무실 줄·바닥', '큰 사무실'] as const) {
    await goPage(page, `views/${MODES[name]}`);
    await expect(preview(page, name).locator('.desk-station')).not.toHaveCount(0);
    await expect(preview(page, name).getByText(/동료 \d/)).toHaveCount(0);
  }
});

test('an empty office previews the sample colleagues', async ({ page }) => {
  const empty = office();
  empty.sessions = [];
  empty.notices = [];
  await bridge(page, empty);
  await openLook(page);
  await goPage(page, 'views/office');
  await expect(page.getByText('동료가 오기 전까지는 예시 동료로 보여 줘요.')).toBeVisible();
  await expect(preview(page, '큰 사무실').locator('.desk-station')).not.toHaveCount(0);
});

test('quick clicks on the counted groups build on each other; the last group stays on', async ({
  page,
}) => {
  await bridge(page, office());
  await page.addInitScript(() => ((window as any).slow = true));
  await openLook(page);
  await goPage(page, 'views/pet');
  await unfold(page);
  const groups = pane(page).getByRole('group', { name: '셀 항목' });
  // Two clicks before the first answer is back: both stick.
  await groups.getByRole('button', { name: '확인할 결과' }).click();
  await groups.getByRole('button', { name: '대기' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).fixture.preferences.views?.pet?.tallyGroups))
    .toEqual(['attention', 'working']);
  await groups.getByRole('button', { name: '나를 기다려요' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).fixture.preferences.views?.pet?.tallyGroups))
    .toEqual(['working']);
  // The pill must count something: the last group cannot be turned off.
  await expect(groups.getByRole('button', { name: '일하는 중' })).toBeDisabled();
  // One choice for every numbers pill: with the pet's off, the row's still counts by it.
  await toggle(page, '숫자 알약').click();
  await expect(groups.getByRole('button', { name: '확인할 결과' })).toBeEnabled();
});

test('the row and tiny pages carry the numbers pill switch, on by default', async ({ page }) => {
  await bridge(page, office());
  await openLook(page);
  for (const name of ['사무실 줄·바닥', '쪼꼬미'] as const) {
    await goPage(page, `views/${MODES[name]}`);
    await expect(toggle(page, '숫자 알약')).toHaveAttribute('aria-checked', 'true');
    await expect(preview(page, name).locator('.dock-pill .tally-pill')).toHaveCount(1);
  }
});

test('counting only a group the pet is not showing still lets the arrows reach it', async ({
  page,
}) => {
  const snapshot = office({ views: { pet: { tallyGroups: ['working'] } } });
  // One at work, one calling (the pet shows the caller), one long resting; no news to read.
  Object.assign(snapshot.sessions[2], { status: 'idle', updatedAt: Date.now() - 5 * 3600_000 });
  snapshot.notices = [];
  await bridge(page, snapshot);
  await page.goto('/?lang=ko#mini');
  await page.locator('.dock-pet-anchor').hover();
  await page.getByRole('button', { name: '다음 동료' }).click();
  await expect(page.locator('.dock-pet-name')).toHaveText('동료 0');
});
