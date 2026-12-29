import { _electron as electron, expect } from 'playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { focusTests, quietEnv } from './quiet-smoke.mjs';

// Every step here is about which card window holds the OS focus: it only means something when
// the app may take the screen.
if (!focusTests) {
  console.log(
    'Card windows smoke skipped: run with AGENT_OFFICE_FOCUS_TESTS=1 when the screen is free.',
  );
  process.exit(0);
}

const temp = await mkdtemp(path.join(os.tmpdir(), 'agent-office-cards-'));
const now = new Date().toISOString();
const sources = Object.fromEntries(
  ['claude', 'codex', 'openclaw'].map((p) => [p, path.join(temp, p)]),
);
const jsonl = async (file, rows) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
};
await jsonl(path.join(sources.claude, 'projects', 'demo', 'claude.jsonl'), [
  {
    type: 'user',
    sessionId: 'claude-test',
    timestamp: now,
    cwd: '/tmp/card-test',
    message: { role: 'user', content: '팝업 카드를 확인해 주세요' },
  },
  {
    type: 'assistant',
    sessionId: 'claude-test',
    timestamp: now,
    message: {
      id: 'm1',
      role: 'assistant',
      content: [{ type: 'text', text: '합성 Claude 카드입니다.' }],
      stop_reason: 'end_turn',
    },
  },
]);
await jsonl(path.join(sources.codex, 'sessions', 'codex.jsonl'), [
  { type: 'session_meta', timestamp: now, payload: { id: 'codex-test', cwd: '/tmp/card-test' } },
  {
    type: 'response_item',
    timestamp: now,
    payload: {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: '위치를 기억해 주세요' }],
    },
  },
]);
await jsonl(path.join(sources.openclaw, 'agents', 'test', 'sessions', 'claw.jsonl'), [
  { type: 'session', id: 'claw-test', timestamp: now, cwd: '/tmp/card-test' },
  {
    type: 'message',
    id: 'm',
    timestamp: now,
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '합성 세 번째 카드입니다.' }],
      stopReason: 'stop',
    },
  },
]);
/** A session waiting for an answer, written when the next to-do (#574) is tried below. */
const QUESTION = '합성 질문: 어느 색으로 할까요?';
const asking = () => {
  const timestamp = new Date().toISOString();
  const input = {
    questions: [
      {
        question: QUESTION,
        header: '색',
        multiSelect: false,
        options: [{ label: '빨강' }, { label: '파랑' }],
      },
    ],
  };
  return [
    {
      type: 'user',
      sessionId: 'asks-test',
      timestamp,
      cwd: '/tmp/card-test',
      message: { role: 'user', content: '색을 골라 주세요' },
    },
    {
      type: 'assistant',
      sessionId: 'asks-test',
      timestamp,
      message: {
        id: 'q1',
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_q', name: 'AskUserQuestion', input }],
        stop_reason: 'tool_use',
      },
    },
  ];
};
// The session brief beta (#500) below never asks a model: its engine is Codex, whose provider here
// is one of the person's own routing, which the brief refuses before running anything
// (server/brief/engines.ts `codexCustomRouting`).
await mkdir(sources.codex, { recursive: true });
await writeFile(path.join(sources.codex, 'config.toml'), 'model_provider = "smoke-offline"\n');
const launch = () =>
  electron.launch({
    executablePath: process.env.AGENT_OFFICE_EXECUTABLE,
    args: [
      ...(process.env.AGENT_OFFICE_EXECUTABLE ? [] : ['.']),
      `--user-data-dir=${path.join(temp, 'profile')}`,
    ],
    env: {
      ...process.env,
      ...quietEnv,
      AGENT_OFFICE_DATA_DIR: path.join(temp, 'data'),
      CLAUDE_CONFIG_DIR: sources.claude,
      CODEX_HOME: sources.codex,
      OPENCLAW_STATE_DIR: sources.openclaw,
      AGENT_OFFICE_GEMINI_DIR: path.join(sources.openclaw, '..', 'gemini'),
    },
  });
let app;
try {
  app = await launch();
  const main = await app.firstWindow();
  await main.locator('.office-guide').waitFor();
  await main.getByRole('button', { name: /^(Explore on my own|직접 둘러볼게요)$/ }).click();
  await main.evaluate(() => window.office.preferences({ locale: 'ko' }));
  const [dock] = await Promise.all([
    app.waitForEvent('window'),
    main.evaluate(() => window.office.window('mini')),
  ]);
  await dock.waitForFunction(() => !!window.office);
  const open = (id) =>
    dock.evaluate(
      (id) => window.office.card('open', { id }, { x: 1000, y: 700, width: 120, height: 60 }),
      id,
    );
  const newCard = async (id) => {
    const [p] = await Promise.all([app.waitForEvent('window'), open(id)]);
    await p.waitForFunction(() => !!window.office);
    await p.bringToFront();
    await p.evaluate(() => window.office.card('focus'));
    await p.locator('.inspector-card').waitFor();
    await p.waitForFunction(() => document.hasFocus());
    return p;
  };
  const visible = async (p) => (await app.browserWindow(p)).evaluate((w) => w.isVisible());
  const bounds = async (p) => (await app.browserWindow(p)).evaluate((w) => w.getBounds());
  const cardsCount = () => app.windows().filter((p) => p.url().endsWith('#card')).length;
  // macOS: a card panel (preview, pinned, on top) made key while another app is active only blinks
  // its cursor, so opening one or pressing into its text box (`card('focus')`) activates the app
  // (#417) — but only while that cannot switch to the Space of another window: here the big office
  // is hidden behind the desk panel, so the first card does. Every card panel, a plain pinned one
  // too, is on every Space (macOS keeps a `type: 'panel'` window there whatever
  // `setVisibleOnAllWorkspaces` says), so panels alone never block it; a shown single-Space window
  // (the big office) does (`cardActivatesApp`).
  if (process.platform === 'darwin')
    await app.evaluate(({ app }) => {
      globalThis.cardAppFocusCalls = 0;
      const focus = app.focus.bind(app);
      app.focus = (...args) => {
        globalThis.cardAppFocusCalls++;
        // The window-server reading the activation went by, as the card noted it just before
        // (desktop/card-windows.ts `noteRead`), for the press below.
        const read = globalThis.agentOfficeCardRead;
        globalThis.cardAppFocusReadings?.push(read?.outcome === 'activated' ? read.reading : null);
        return focus(...args);
      };
    });
  const appFocusCalls = () => app.evaluate(() => globalThis.cardAppFocusCalls);
  const a = await newCard('codex:codex-test');
  const aw = await app.browserWindow(a);
  if (process.platform === 'darwin')
    assert.equal(await aw.evaluate((w) => w.isVisibleOnAllWorkspaces()), true);
  if (process.platform === 'darwin')
    assert.ok(
      (await appFocusCalls()) > 0,
      'a card opened from the desk panel, the big office hidden, activates the app',
    );
  const desired = await app.evaluate(({ screen }) => {
    const area = screen.getPrimaryDisplay().workArea;
    return { x: area.x + 40, y: area.y + 40, width: 500, height: Math.min(640, area.height - 40) };
  });
  await aw.evaluate((w, b) => {
    w.setBounds(b);
    w.emit('resized');
  }, desired);
  await a.bringToFront();
  await a.waitForFunction(() => document.hasFocus());
  await a.getByRole('button', { name: '위치 기억', exact: true }).click();
  await expect(a.getByRole('button', { name: '위치 기억', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const remembered = await bounds(a);
  await a.evaluate(() => window.office.card('close'));
  await open('codex:codex-test');
  await a.locator('.inspector-card').waitFor();
  assert.deepEqual(await bounds(a), remembered, 'another anchor does not move a remembered popup');
  await a.locator('.card-composer textarea').fill('A의 미전송 글');
  await a.locator('.card-head .card-pin').click();
  await expect(a.locator('.card-head .card-pin')).toHaveAttribute('aria-pressed', 'true');
  // Pinned means kept open, not kept on top: other windows may cover it.
  assert.equal(await aw.evaluate((w) => w.isAlwaysOnTop()), false, 'a pinned card is ordinary');
  const titleA = await a.locator('.card-head h2').textContent();
  // A is pinned now: still a panel, so still on every Space. Showing it cannot switch Spaces.
  if (process.platform === 'darwin') {
    assert.equal(await aw.evaluate((w) => w.isVisibleOnAllWorkspaces()), true, 'pinned panel');
    await app.evaluate(() => (globalThis.cardAppFocusCalls = 0));
  }
  const b = await newCard('claude:claude-test');
  await b.locator('.card-head .card-pin').click();
  await expect(b.locator('.card-head .card-pin')).toHaveAttribute('aria-pressed', 'true');
  await b.locator('.card-composer textarea').fill('B의 미전송 글');
  assert.deepEqual(await bounds(a), remembered, 'pinning never repositions an existing card');
  assert.notDeepEqual(await bounds(b), remembered, 'new popup leaves the pinned header reachable');
  assert.equal(await a.locator('.card-head h2').textContent(), titleA);
  await expect(a.locator('.card-composer textarea')).toHaveValue('A의 미전송 글');
  const count = cardsCount();
  await open('codex:codex-test');
  assert.equal(cardsCount(), count, 'opening a pinned colleague reuses its window');
  await expect(a.locator('.card-composer textarea')).toHaveValue('A의 미전송 글');
  const bookmark = await a.evaluate(async () => {
    const s = await window.office.detail('codex:codex-test');
    const e = s.events.find((e) => e.kind === 'user');
    if (!e) throw Error('Synthetic bookmark event missing');
    return (await window.office.bookmark(s.id, e.id, '')).bookmark;
  });
  await a.bringToFront();
  await a.getByRole('tab', { name: '기억 메모', exact: true }).click();
  await a
    .locator('.bookmark-card')
    .getByRole('button', { name: '원문 대화로 이동', exact: true })
    .click();
  await expect(a.locator('.conversation-message.is-focused')).toHaveCount(1);
  await a.getByRole('tab', { name: '작업 정보', exact: true }).click();
  const titleB = await b.locator('.card-head h2').textContent();
  await b.evaluate(
    (bookmark) =>
      window.office.card('select', {
        id: bookmark.sessionId,
        bookmark: { eventId: bookmark.eventId, at: bookmark.at },
      }),
    bookmark,
  );
  await expect(a.getByRole('tab', { name: '대화', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(a.locator('.conversation-message.is-focused')).toHaveCount(1);
  assert.equal(
    await b.locator('.card-head h2').textContent(),
    titleB,
    'bookmark reuse leaves its source pinned card alone',
  );
  assert.equal(cardsCount(), count, 'bookmark navigation reuses the destination pinned card');
  await assert.rejects(() =>
    b.evaluate(() =>
      window.office.card('select', {
        id: 'codex:codex-test',
        bookmark: { eventId: 'x'.repeat(1001), at: 1 },
      }),
    ),
  );
  const clawId = await main.evaluate(
    async () =>
      (await window.office.snapshot()).sessions.find((s) => s.provider === 'openclaw')?.id,
  );
  assert.ok(clawId);
  const c = await newCard(clawId);
  await b.evaluate((id) => window.office.card('select', { id }), clawId);
  await expect
    .poll(() => b.evaluate(async () => (await window.office.cardState()).target.id))
    .toBe(clawId);
  await expect.poll(() => visible(c)).toBe(false);
  await assert.rejects(() => c.evaluate(() => window.office.card('pin-on')));
  assert.equal((await b.evaluate(() => window.office.cardState())).pinned, true);
  await b.evaluate(() => window.office.card('select', { id: 'claude:claude-test' }));
  await open(clawId);
  await c.locator('.inspector-card').waitFor();
  await c.bringToFront();
  await c.waitForTimeout(600);
  await aw.evaluate((w) => w.focus());
  await expect.poll(() => visible(c)).toBe(false);
  assert.equal(await visible(a), true);
  assert.equal(await visible(b), true, 'blur closes only the ordinary preview');
  await assert.rejects(() => main.evaluate(() => window.office.card('pin-on')));
  await assert.rejects(() => main.evaluate(() => window.office.card('pin-top')));
  await b.bringToFront();
  const bw = await app.browserWindow(b);
  // The pin's next state: pinned on top. Still kept open, now above other windows.
  await expect(b.locator('.card-head .card-pin')).toHaveAttribute('data-pin', 'pinned');
  await b.locator('.card-head .card-pin').click();
  await expect(b.locator('.card-head .card-pin')).toHaveAttribute('data-pin', 'top');
  await expect(b.locator('.card-head .card-pin')).toHaveAccessibleName(
    '이 카드 고정: 맨 위 고정 → 고정 안 함',
  );
  assert.equal(await bw.evaluate((w) => w.isAlwaysOnTop()), true, 'pinned on top floats');
  assert.equal(await visible(c), false, 'pinning on top leaves the hidden preview alone');
  await aw.evaluate((w) => w.focus());
  await b.waitForTimeout(700);
  assert.equal(await visible(b), true, 'a card pinned on top stays when focus leaves');
  if (process.platform === 'darwin') {
    assert.ok(
      (await appFocusCalls()) > 0,
      'pinned and on-top card panels, the big office hidden, still activate the app',
    );
    // The big office shown (an ordinary window on one Space): on the Space on screen, activating
    // moves nothing, so card panels still do; once the person changes Spaces it may be elsewhere,
    // and no card panel activates the app, so the screen never moves to its Space (#386).
    const mw = await app.browserWindow(main);
    assert.equal(await mw.evaluate((w) => w.isVisibleOnAllWorkspaces()), false, 'one Space');
    await mw.evaluate((w) => w.showInactive());
    await app.evaluate(() => (globalThis.cardAppFocusCalls = 0));
    await b.evaluate(() => window.office.card('focus'));
    assert.ok((await appFocusCalls()) > 0, 'a big office shown on this Space lets a card activate');
    // The window server is stood in for (desktop/spaces.ts reads it when a card is held back
    // with the app not active): every window of the app on screen but the big office, so that one
    // is on another Space (the card anchor of #510, put on this Space, is listed as it would be).
    const officeId = await mw.evaluate((w) => w.id);
    await app.evaluate(({ BrowserWindow }, office) => {
      // macOS's own setting stood in for too: activating switches Spaces (the default), whatever
      // the runner has set (desktop/spaces.ts `readActivationSwitchesSpaces`).
      globalThis.agentOfficeSpacesSwitch = true;
      globalThis.agentOfficeOnScreen = () =>
        BrowserWindow.getAllWindows()
          .filter((w) => w.id !== office && !w.isDestroyed() && w.isVisible())
          .map((w) => Number(/^window:(\d+):/.exec(w.getMediaSourceId())?.[1]))
          .filter((n) => n > 0);
    }, officeId);
    await app.evaluate(({ systemPreferences }) =>
      systemPreferences.postWorkspaceNotification(
        'NSWorkspaceActiveSpaceDidChangeNotification',
        {},
      ),
    );
    // A press stands while the pointer is on the card (desktop/card-windows.ts `moot`): put the
    // card under it. The card is kept inside the work area — macOS keeps a window below the menu
    // bar, and a CI runner may leave the pointer up there (#490: pointer at 10,10, card clamped
    // to y 25, so the press no longer stood) — and the pointer is moved onto it when it is not.
    const bId = await bw.evaluate((w) => w.id);
    const bAt = await bounds(b);
    const pointer = await app.evaluate(({ BrowserWindow, screen }, id) => {
      const w = BrowserWindow.fromId(id);
      const at = screen.getCursorScreenPoint();
      const area = screen.getDisplayNearestPoint(at).workArea;
      const { width, height } = w.getBounds();
      const clamp = (v, lo, size, room) => Math.max(lo, Math.min(v, lo + room - size));
      w.setPosition(
        clamp(at.x - 40, area.x, width, area.width),
        clamp(at.y - 40, area.y, height, area.height),
      );
      const b = w.getBounds();
      const on = at.x >= b.x && at.x < b.x + b.width && at.y >= b.y && at.y < b.y + b.height;
      return { on, center: { x: b.x + Math.round(b.width / 2), y: b.y + 60 } };
    }, bId);
    // GitHub-hosted runners only: a throwaway machine's pointer, never a person's (AGENTS.md).
    const hosted =
      process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
    if (!pointer.on && hosted)
      execFileSync('/usr/bin/osascript', [
        '-l',
        'JavaScript',
        '-e',
        `ObjC.import('CoreGraphics'); $.CGWarpMouseCursorPosition({ x: ${pointer.center.x}, y: ${pointer.center.y} });`,
      ]);
    const pointerOnCard = () =>
      app.evaluate(({ BrowserWindow, screen }, id) => {
        const at = screen.getCursorScreenPoint();
        const b = BrowserWindow.fromId(id).getBounds();
        return at.x >= b.x && at.x < b.x + b.width && at.y >= b.y && at.y < b.y + b.height;
      }, bId);
    // Elsewhere (a shared Mac, the pointer over the menu bar or the Dock) the pointer is never
    // moved: only the press that needs it is skipped below.
    const pressable = pointer.on || hosted;
    if (pressable)
      await expect
        .poll(pointerOnCard, { message: 'the pointer is on the card for the press' })
        .toBe(true);
    // #510: the big office truly on another Space (the stand-in does not list it) and another app
    // in front: a press into the card activates the app with the anchor — an invisible ordinary
    // window of the app put on the Space on screen first, activated only once the window server
    // lists it there, so macOS has a window of the app here and stays (desktop/card-anchor.ts).
    // CI cannot make a second Space: what is checked is the decision, that the anchor is an
    // ordinary one-Space window the real window server lists on screen at the activation, and (on
    // a hosted runner, where another app can be put in front for real) that the app is active with
    // the card key afterwards, so the keys reach the card.
    // A press stands only while the pointer is on the card (`cardMoot`): skipped otherwise.
    if (pressable) {
      // Another app in front: on a hosted runner for real (Finder, and the app seen inactive);
      // elsewhere AppKit's answer is stood in for, never another app brought forward on a
      // person's Mac.
      const pressInactive = async () => {
        await app.evaluate(() => {
          globalThis.cardAppFocusCalls = 0;
          globalThis.agentOfficeCardReadProbe = true;
          // The anchor counts only once the real window server lists it, before the activation.
          globalThis.agentOfficeOnScreenReal = true;
          delete globalThis.agentOfficeCardAnchor;
        });
        if (hosted) {
          execFileSync('/usr/bin/osascript', ['-e', 'tell application "Finder" to activate']);
          await expect
            .poll(() => app.evaluate(({ app }) => app.isActive()), {
              message: 'Finder in front: the app is not active',
            })
            .toBe(false);
          await b.evaluate(() => window.office.card('focus'));
          return;
        }
        await app.evaluate(({ app }) => {
          globalThis.agentOfficeRealIsActive = app.isActive;
          app.isActive = () => false;
          app.emit('did-resign-active');
        });
        await b.evaluate(() => window.office.card('focus'));
        await app.evaluate(({ app }) => {
          app.isActive = globalThis.agentOfficeRealIsActive;
          delete globalThis.agentOfficeRealIsActive;
        });
      };
      const anchorNoted = () => app.evaluate(() => globalThis.agentOfficeCardAnchor ?? null);
      await pressInactive();
      await expect
        .poll(anchorNoted, {
          timeout: 5_000,
          message: 'a press held back by a window on another Space activates with the anchor',
        })
        .not.toBeNull()
        .catch(async (error) => {
          // What the card and the focus log said, so the cause is in the run's output.
          const state = await app.evaluate(({ app, BrowserWindow, screen }, id) => {
            const w = BrowserWindow.fromId(id);
            const at = screen.getCursorScreenPoint();
            const r = w.getBounds();
            return {
              active: app.isActive(),
              key: w.isFocused(),
              pointerOn:
                at.x >= r.x && at.x < r.x + r.width && at.y >= r.y && at.y < r.y + r.height,
              read: globalThis.agentOfficeCardRead ?? null,
            };
          }, bId);
          console.log('anchored press failed:', JSON.stringify(state));
          if (await app.evaluate(({ app }) => app.isPackaged)) {
            const dir = await app.evaluate(({ app }) => app.getPath('logs'));
            const text = await readFile(path.join(dir, 'card-focus.log'), 'utf8').catch(() => '');
            console.log('card focus log at failure:\n' + text.split('\n').slice(-12).join('\n'));
          }
          throw error;
        });
      const anchor = await anchorNoted();
      // The real window server (not the stand-in) lists the anchor on the Space on screen.
      const pid = await app.evaluate(() => process.pid);
      const onScreen = JSON.parse(
        execFileSync('/usr/bin/osascript', [
          '-l',
          'JavaScript',
          '-e',
          `ObjC.import('CoreGraphics');
        function run(argv) {
          const ref = $.CGWindowListCopyWindowInfo(
            $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,
            $.kCGNullWindowID,
          );
          const list = ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [];
          return JSON.stringify(
            list.filter((w) => w.kCGWindowOwnerPID === Number(argv[0])).map((w) => w.kCGWindowNumber),
          );
        }`,
          String(pid),
        ]).toString(),
      );
      console.log('card anchor:', JSON.stringify(anchor), 'on screen:', JSON.stringify(onScreen));
      assert.ok((await appFocusCalls()) > 0, 'the anchored press asks to activate the app');
      assert.equal(anchor.visible, true, 'the anchor is on screen');
      assert.equal(anchor.allSpaces, false, 'the anchor is an ordinary one-Space window');
      assert.equal(anchor.focusable, false, 'the anchor never takes the keys');
      // The card's key state live, not the snapshot: activation may finish a moment later.
      await expect
        .poll(() => bw.evaluate((w) => w.isFocused()), {
          message: 'the card is key as the app activates',
        })
        .toBe(true);
      const cardAt = await bounds(b);
      assert.ok(
        anchor.bounds.x >= cardAt.x &&
          anchor.bounds.y >= cardAt.y &&
          anchor.bounds.x < cardAt.x + cardAt.width &&
          anchor.bounds.y < cardAt.y + cardAt.height,
        `the anchor is under the card, on its display: ${JSON.stringify({ anchor, cardAt })}`,
      );
      assert.ok(
        onScreen.includes(anchor.number),
        `the window server lists the anchor on screen: ${anchor.number} ${JSON.stringify(onScreen)}`,
      );
      if (hosted) {
        // Another app was in front for real: the app is active now and the card has the keys.
        await expect
          .poll(() => app.evaluate(({ app }) => app.isActive()), {
            message: 'the anchored press made the app active',
          })
          .toBe(true);
        await expect.poll(() => bw.evaluate((w) => w.isFocused())).toBe(true);
        await expect.poll(() => b.evaluate(() => document.hasFocus())).toBe(true);
      }
      // Pressed again, the same way; a Space change right after the anchored activation is taken for
      // the screen having moved after all (`cardAnchorYanked`): the anchor goes, and no more
      // anchoring in this run — the press below is held back as before #510.
      await pressInactive();
      await expect.poll(anchorNoted, { timeout: 5_000 }).not.toBeNull();
      await app.evaluate(({ systemPreferences }) =>
        systemPreferences.postWorkspaceNotification(
          'NSWorkspaceActiveSpaceDidChangeNotification',
          {},
        ),
      );
      await expect
        .poll(() =>
          app.evaluate(
            ({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.isVisible() ?? false,
            anchor.id,
          ),
        )
        .toBe(false);
      await app.evaluate(() => {
        delete globalThis.agentOfficeCardAnchor;
        delete globalThis.agentOfficeCardReadProbe;
        delete globalThis.agentOfficeOnScreenReal;
      });
    } else console.log('anchored card press skipped: pointer off the card');
    // Another app in front (the card only blinks its cursor while the keys go there).
    await app.evaluate(({ app }) => app.emit('did-resign-active'));
    await app.evaluate(() => {
      globalThis.cardAppFocusCalls = 0;
      delete globalThis.agentOfficeCardRead;
      globalThis.agentOfficeCardReadProbe = true;
      const stub = globalThis.agentOfficeOnScreen;
      globalThis.agentOfficeOnScreenReads = 0;
      globalThis.agentOfficeOnScreen = () => {
        globalThis.agentOfficeOnScreenReads++;
        return stub();
      };
    });
    // AppKit says inactive too, as for the anchored presses above: only the yank keeps this one
    // from anchoring.
    await app.evaluate(({ app }) => {
      globalThis.agentOfficeRealIsActive = app.isActive;
      app.isActive = () => false;
    });
    await b.evaluate(() => window.office.card('focus'));
    await app.evaluate(({ app }) => {
      app.isActive = globalThis.agentOfficeRealIsActive;
      delete globalThis.agentOfficeRealIsActive;
    });
    if (pressable)
      await expect
        .poll(() => app.evaluate(() => globalThis.agentOfficeOnScreenReads), { timeout: 5_000 })
        .toBeGreaterThan(0);
    assert.equal(
      await app.evaluate(() => globalThis.agentOfficeCardAnchor ?? null),
      null,
      'no anchor after a yank',
    );
    if (pressable) {
      // Held back because the office is away, not by the pointer guard (`cardReadOutcome`).
      await expect
        .poll(() => app.evaluate(() => globalThis.agentOfficeCardRead?.outcome ?? null), {
          timeout: 5_000,
        })
        .toBe('away');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal(
        await appFocusCalls(),
        0,
        'a big office maybe on another Space keeps card panels from activating',
      );
    } else console.log('card press held back by another Space skipped: pointer off the card');
    // A card panel takes the keys whatever came of activating the app: activation refused (the
    // big office on another Space per the stand-in, anchoring stopped by the yank above) and
    // Finder in front, a press still makes the card the key window without the app asking to be
    // activated, and the keys — typing, and ⌘C on a selection with the app not active — reach it
    // (desktop/card-windows.ts `makeKey`, `cardEditCommand`). Only on a hosted runner, where
    // another app can be put in front for real; OS keys only when the runner lets osascript post
    // them (Accessibility), never on a person's Mac.
    if (hosted) {
      execFileSync('/usr/bin/osascript', ['-e', 'tell application "Finder" to activate']);
      await expect
        .poll(() => app.evaluate(({ app }) => app.isActive()), {
          message: 'Finder in front: the app is not active',
        })
        .toBe(false);
      // Not key to begin with: the press has to make it key.
      await bw.evaluate((w) => w.blur());
      await expect
        .poll(() => bw.evaluate((w) => w.isFocused()), { message: 'the card starts not key' })
        .toBe(false);
      const pressLines = async () => {
        if (!(await app.evaluate(({ app }) => app.isPackaged))) return null;
        const dir = await app.evaluate(({ app }) => app.getPath('logs'));
        const text = await readFile(path.join(dir, 'card-focus.log'), 'utf8').catch(() => '');
        const id = await bw.evaluate((w) => w.id);
        return text
          .trim()
          .split('\n')
          .map((l) => {
            try {
              return JSON.parse(l);
            } catch {
              return null;
            }
          })
          .filter((l) => l?.event === 'press' && l.window === id);
      };
      // Earlier presses of this card are logged already: only a line after them is this press's.
      const before = (await pressLines())?.length ?? 0;
      await app.evaluate(() => (globalThis.cardAppFocusCalls = 0));
      await b.evaluate(() => window.office.card('focus'));
      await expect
        .poll(() => bw.evaluate((w) => w.isFocused()), {
          message: 'a press makes the card key with activation refused',
        })
        .toBe(true);
      // The app never asked to be activated (macOS may still make it active on its own here: a
      // runner's Finder has no window of its own in front).
      assert.equal(await appFocusCalls(), 0, 'activation stays refused');
      const activeAfterPress = await app.evaluate(({ app }) => app.isActive());
      if ((await pressLines()) !== null) {
        await expect
          .poll(async () => (await pressLines()).length, { message: 'the press is logged' })
          .toBeGreaterThan(before);
        const press = (await pressLines()).at(-1);
        console.log('card key press:', JSON.stringify({ activeAfterPress, press }));
        assert.equal(press.key, true, `the press line says key:true: ${JSON.stringify(press)}`);
        assert.equal(press.activated, false, 'logged as not activated');
      } else console.log('card key press:', JSON.stringify({ activeAfterPress }));
      const trusted =
        execFileSync('/usr/bin/osascript', [
          '-l',
          'JavaScript',
          '-e',
          "ObjC.import('ApplicationServices'); String(!!$.AXIsProcessTrusted())",
        ])
          .toString()
          .trim() === 'true';
      console.log('osascript may post keys:', trusted);
      // Real key presses through the window server (`CGEventPost`): what a person's keys do.
      const post = (flags, ...codes) =>
        execFileSync('/usr/bin/osascript', [
          '-l',
          'JavaScript',
          '-e',
          `ObjC.import('CoreGraphics');
        function run(argv) {
          const flags = Number(argv[0]);
          for (const code of argv.slice(1).map(Number))
            for (const down of [true, false]) {
              const e = $.CGEventCreateKeyboardEvent(null, code, down);
              if (flags) $.CGEventSetFlags(e, flags);
              $.CGEventPost($.kCGHIDEventTap, e);
              delay(0.03);
            }
        }`,
          String(flags),
          ...codes.map(String),
        ]);
      const box = b.locator('.card-composer textarea');
      const draft = await box.inputValue();
      if (trusted) {
        await box.focus();
        await box.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
        // a, b, c (ANSI key codes).
        post(0, 0, 11, 8);
        await expect
          .poll(() => box.inputValue(), { message: 'typing reaches the key card' })
          .toBe(`${draft}abc`);
        await box.fill(draft);
      } else console.log('card typing by OS keys skipped: osascript may not post keys');
      // ⌘C on a selection in the card (a chat bubble, else its title) with the app not active:
      // the Edit menu is never offered the key then, so the card copies it itself. AppKit's
      // answer is stood in for (macOS may have made the app active above), and the key goes to
      // the page as the window server would hand it (`sendInputEvent`), never to the menu.
      await app.evaluate(({ clipboard }) => clipboard.writeText('card-smoke-clipboard'));
      const selected = await b.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        const el =
          document.querySelector('.message-bubble') ?? document.querySelector('.card-head h2');
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return selection.toString().trim();
      });
      assert.ok(selected.length > 0, 'something selected in the card');
      await app.evaluate(({ app }) => {
        globalThis.agentOfficeRealIsActive = app.isActive;
        app.isActive = () => false;
      });
      try {
        await bw.evaluate((w) =>
          w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers: ['meta'] }),
        );
        await expect
          .poll(
            () => app.evaluate(async ({ clipboard }) => String(await clipboard.readText()).trim()),
            {
              message: "⌘C copies the card's selection with the app not active",
            },
          )
          .toBe(selected);
      } finally {
        await app.evaluate(({ app }) => {
          app.isActive = globalThis.agentOfficeRealIsActive;
          delete globalThis.agentOfficeRealIsActive;
        });
      }
      await b.evaluate(() => getSelection().removeAllRanges());
      // Back as the steps below expect it: the app active, its `did-become-active` delivered
      // (a late one would undo the stand-in resign below), and the stand-in readings above aged
      // out of the 2 s a reading is reused for (`recentSpaces`).
      await app.evaluate(({ app }) => app.focus({ steal: true }));
      await expect.poll(() => app.evaluate(({ app }) => app.isActive())).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 2500));
    } else console.log('card keys with the app inactive skipped: not a hosted runner');
    // The big office is in fact on this Space (the person came back to it, #486): it still counts
    // as maybe elsewhere since that Space change, but one press reads the real window server and
    // asks to activate the app. Whether macOS then sends the keys to the card is checked by hand
    // (the PR's 사용자 확인 필요): this only proves the activation is asked for.
    // In one go: a reading taken from here on (the press's, or the pointer's on the card) is kept.
    await app.evaluate(() => {
      delete globalThis.agentOfficeOnScreen;
      delete globalThis.agentOfficeSpacesReading;
      delete globalThis.agentOfficeCardRead;
    });
    if (pressable) {
      await app.evaluate(({ app }) => app.emit('did-resign-active'));
      await app.evaluate(() => {
        globalThis.cardAppFocusCalls = 0;
        globalThis.cardAppFocusReadings = [];
      });
      await b.evaluate(() => window.office.card('focus'));
      const office = await mw.evaluate((w) => w.getMediaSourceId());
      // What the press made of it when it read (desktop/card-windows.ts `noteRead`) and the last
      // reading, printed so a failure here says why.
      const diagnosis = () =>
        app.evaluate(() => ({
          read: globalThis.agentOfficeCardRead ?? null,
          reading: globalThis.agentOfficeSpacesReading ?? null,
          activations: globalThis.cardAppFocusReadings,
        }));
      await expect
        .poll(() => appFocusCalls(), {
          timeout: 8_000,
          message: 'the press activates the app once the real reading says the office is here',
        })
        .toBeGreaterThan(0)
        .catch(async (error) => {
          console.log('card read at failure:', office, JSON.stringify(await diagnosis()));
          throw error;
        });
      const seen = await diagnosis();
      console.log('card read (real window server):', office, JSON.stringify(seen));
      // The first activation went by a real window-server reading (taken by the press, or as the
      // pointer came onto the card): a usable list with the big office on it.
      const [reading] = seen.activations;
      assert.equal(reading?.source, 'window-server', 'activated on a real reading');
      assert.equal(reading.status, 'ok', `window server read: ${JSON.stringify(reading)}`);
      assert.ok(
        reading.ids.includes(Number(/^window:(\d+):/.exec(office)?.[1])),
        `the big office is listed on screen: ${office} ${JSON.stringify(reading)}`,
      );
      await app.evaluate(() => {
        delete globalThis.agentOfficeCardReadProbe;
        delete globalThis.cardAppFocusReadings;
      });
    } else console.log('card press on the real window server skipped: pointer off the card');
    await app.evaluate(() => delete globalThis.agentOfficeCardReadProbe);
    await bw.evaluate((w, at) => w.setBounds(at), bAt);
    await mw.evaluate((w) => w.hide());
  }
  assert.equal(await aw.evaluate((w) => w.isAlwaysOnTop()), false, 'other pins stay ordinary');
  await b.bringToFront();
  // …and the cycle's last step returns it to the preview.
  await b.locator('.card-head .card-pin').click();
  await expect(b.locator('.card-head .card-pin')).toHaveAttribute('aria-pressed', 'false');
  await expect(b.locator('.card-head .card-pin')).toHaveAttribute('data-pin', 'off');
  assert.equal(await bw.evaluate((w) => w.isAlwaysOnTop()), true, 'the preview floats again');
  await expect.poll(() => c.isClosed()).toBe(true);
  await expect(b.locator('.card-composer textarea')).toHaveValue('B의 미전송 글');
  await b.locator('.card-head .card-pin').click();
  await a.bringToFront();
  await a.getByRole('button', { name: '업무 카드 닫기', exact: true }).click();
  await expect.poll(() => a.isClosed()).toBe(true);
  assert.equal(await visible(b), true, 'closing one pinned window leaves the other alone');
  const reopened = await newCard('codex:codex-test');
  await expect(reopened.locator('.card-composer textarea')).toHaveValue('A의 미전송 글');
  await expect(reopened.getByRole('button', { name: '인수인계 꾸리기' })).toHaveCount(0);
  await expect(
    reopened.locator('.card-head').getByRole('button', { name: '사무실에 고정', exact: true }),
  ).toHaveCount(0);
  await reopened.getByRole('button', { name: '카드 메뉴', exact: true }).click();
  await expect(
    reopened.getByRole('menuitem', { name: '사무실에 고정', exact: true }),
  ).toBeVisible();
  await reopened.keyboard.press('Escape');
  await reopened.screenshot({ path: '.local/popup-position-and-pin.png' });
  await b.screenshot({ path: '.local/popup-pinned-colleague.png' });
  // The session brief (#500) opened from a card grows its window beside the card: left when the
  // screen has room there, else right, else it lies over the card. The card keeps its spot and
  // size on screen either way.
  await main.evaluate(() =>
    window.office.preferences({
      sessionBrief: { enabled: true, engine: 'codex', noticeSeen: true },
    }),
  );
  await b.bringToFront();
  const chatB = await bounds(b);
  const areaB = await app.evaluate(({ screen }, r) => screen.getDisplayMatching(r).workArea, chatB);
  await b.locator('.card-head').getByRole('button', { name: '세션 브리핑 열기' }).click();
  const briefB = b.getByRole('complementary', { name: '세션 브리핑' });
  await briefB.waitFor();
  const stateB = await b.evaluate(() => window.office.cardState());
  const placedB = stateB.brief;
  const W = placedB.width;
  // Where windows cannot be placed (native Wayland) it always lies over the card.
  const side = !stateB.briefBeside
    ? 'over'
    : chatB.x - W >= areaB.x
      ? 'left'
      : chatB.x + chatB.width + W <= areaB.x + areaB.width
        ? 'right'
        : 'over';
  assert.equal(placedB.side, side, 'the brief opens on the side with room');
  const grown =
    side === 'left'
      ? { ...chatB, x: chatB.x - W, width: chatB.width + W }
      : side === 'right'
        ? { ...chatB, width: chatB.width + W }
        : chatB;
  await expect.poll(() => bounds(b)).toEqual(grown);
  // The card inside sits where it was on screen, at its size; the brief beside it, not over it.
  const cardBox = () =>
    b.locator('.dock-card').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.width)];
    });
  await expect.poll(cardBox).toEqual([side === 'left' ? W : 0, chatB.width]);
  // Closed, the window is exactly the card again; opened again, it grows the same way.
  await briefB.getByRole('button', { name: '세션 브리핑 닫기' }).click();
  await expect.poll(() => bounds(b)).toEqual(chatB);
  await expect.poll(cardBox).toEqual([0, chatB.width]);
  await b.keyboard.press('Meta+Shift+B');
  await expect.poll(() => bounds(b)).toEqual(grown);
  // B is still pinned as the app quits, its brief open: both come back as they were.
  const pinnedAt = await bounds(b);
  await app.close();
  app = await launch();
  // Restored pinned cards can load before the office. firstWindow() can return the
  // card we close below; later commands must target the office, not that closed page.
  const officePage = () => app.windows().find((p) => p.url().endsWith('/index.html'));
  await expect.poll(() => !!officePage(), { timeout: 15_000 }).toBe(true);
  const restarted = officePage();
  await restarted.waitForFunction(() => !!window.office);
  await expect.poll(() => cardsCount(), { timeout: 15_000 }).toBe(1);
  const back = app.windows().find((p) => p.url().endsWith('#card'));
  await back.locator('.inspector-card').waitFor();
  const backAt = await bounds(back);
  if (JSON.stringify(backAt) !== JSON.stringify(pinnedAt))
    // What was written down and what the card says, for a failure to tell which side lost it.
    console.log(
      JSON.stringify({
        pinnedFile: await readFile(path.join(temp, 'data', 'pinned-cards.json'), 'utf8').catch(
          (e) => String(e),
        ),
        state: await back.evaluate(() => window.office.cardState()).catch((e) => String(e)),
      }),
    );
  assert.deepEqual(backAt, pinnedAt, 'a pinned card reopens where it was');
  assert.equal(
    (await back.evaluate(() => window.office.cardState())).brief?.side,
    side,
    'its brief comes back open beside it',
  );
  const briefBack = back.getByRole('complementary', { name: '세션 브리핑' });
  await briefBack.waitFor();
  await briefBack.getByRole('button', { name: '세션 브리핑 닫기' }).click();
  await expect.poll(() => bounds(back)).toEqual(chatB);
  await expect(back.locator('.card-head .card-pin')).toHaveAttribute('data-pin', 'pinned');
  // Brought back without the focus, beside the big office the start showed on this Space: a press
  // into its text box activates the app as for a card just opened, so the keys reach it.
  if (process.platform === 'darwin') {
    await app.evaluate(({ app }) => {
      globalThis.cardAppFocusCalls = 0;
      const focus = app.focus.bind(app);
      app.focus = (...args) => {
        globalThis.cardAppFocusCalls++;
        // The window-server reading the activation went by, as the card noted it just before
        // (desktop/card-windows.ts `noteRead`), for the press below.
        const read = globalThis.agentOfficeCardRead;
        globalThis.cardAppFocusReadings?.push(read?.outcome === 'activated' ? read.reading : null);
        return focus(...args);
      };
    });
    assert.equal(await (await app.browserWindow(restarted)).evaluate((w) => w.isVisible()), true);
    await back.evaluate(() => window.office.card('focus'));
    assert.ok((await appFocusCalls()) > 0, 'a restored card activates the app when pressed');
    await back.waitForFunction(() => document.hasFocus());
  }
  // Closed by the person, it stays closed on the next start.
  await back.evaluate(() => window.office.card('close')).catch(() => {});
  await expect.poll(() => back.isClosed()).toBe(true);
  const [dock2] = await Promise.all([
    app.waitForEvent('window'),
    restarted.evaluate(() => window.office.window('mini')),
  ]);
  await dock2.waitForFunction(() => !!window.office);
  const [restored] = await Promise.all([
    app.waitForEvent('window'),
    dock2.evaluate(() =>
      window.office.card(
        'open',
        { id: 'codex:codex-test' },
        { x: 1100, y: 800, width: 100, height: 50 },
      ),
    ),
  ]);
  await restored.locator('.inspector-card').waitFor();
  const restoredBounds = await bounds(restored);
  assert.deepEqual(
    { x: restoredBounds.x, y: restoredBounds.y },
    { x: remembered.x, y: remembered.y },
  );
  await expect(restored.getByRole('button', { name: '위치 기억', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(restored.locator('.card-head .card-pin')).toHaveAttribute('aria-pressed', 'false');
  await restored.getByRole('button', { name: '위치 기억', exact: true }).click();
  await restored.evaluate(() => window.office.card('close'));
  await dock2.evaluate(() =>
    window.office.card(
      'open',
      { id: 'claude:claude-test' },
      { x: 1100, y: 800, width: 100, height: 50 },
    ),
  );
  await restored.locator('.inspector-card').waitFor();
  const anchored = await bounds(restored);
  assert.notDeepEqual({ x: anchored.x, y: anchored.y }, { x: remembered.x, y: remembered.y });
  // The quick switch (#466): a session chosen from the keyboard opens its card with the keys in
  // its message box. The app is active (the switch window had the keys), and the big office counts
  // as maybe on another Space since a Space change, the window server standing in to say so: the
  // choice still keeps the app active (`cardActivation` `keep`), with no pointer on the card and
  // no reading to wait for, and the switch window goes only after the card took the keys.
  let quickSwitchFocus = false;
  // Whether the keep-active step ran (the app active on this runner) or was skipped.
  let quickSwitchKeep = 'skipped';
  let nextTodo = false;
  if (process.platform === 'darwin') {
    const mw2 = await app.browserWindow(restarted);
    await mw2.evaluate((w) => w.showInactive());
    await expect.poll(() => mw2.evaluate((w) => w.isVisible())).toBe(true);
    // The big office stands in for one left on another Space. On this runner it is in fact on the
    // Space on screen, so macOS may still tell it shown (`show` follows the window's occlusion on
    // macOS) after the Space change below, which counts it as here again (desktop/spaces.ts
    // `follow`) and the choice takes the plain activate path: a window on another Space never
    // hears that. Its `show` is held back until the keep step is checked (counted, for the log);
    // a `focus` is not, as it would be a real failure of the handoff.
    await app.evaluate(
      ({ BrowserWindow, systemPreferences }, id) => {
        const w = BrowserWindow.fromId(id);
        const emit = w.emit;
        globalThis.bigOfficeElsewhere = { show: 0, focus: 0 };
        w.emit = function (event, ...args) {
          const seen = globalThis.bigOfficeElsewhere;
          if (seen && event === 'show') {
            seen.show++;
            return false;
          }
          if (seen && event === 'focus') seen.focus++;
          return emit.call(this, event, ...args);
        };
        globalThis.bigOfficeBack = () => {
          w.emit = emit;
          delete globalThis.bigOfficeElsewhere;
        };
        globalThis.agentOfficeOnScreen = () => [];
        systemPreferences.postWorkspaceNotification(
          'NSWorkspaceActiveSpaceDidChangeNotification',
          {},
        );
      },
      await mw2.evaluate((w) => w.id),
    );
    const [palette] = await Promise.all([
      app.waitForEvent('window', { predicate: (p) => p.url().endsWith('#switch') }),
      dock2.evaluate(() => window.office.quickSwitch.open()),
    ]);
    await palette.waitForFunction(() => !!window.office);
    await palette.getByRole('combobox').waitFor();
    const pw = await app.browserWindow(palette);
    await expect.poll(() => pw.evaluate((w) => w.isVisible() && w.isFocused())).toBe(true);
    const appActive = await app.evaluate(({ app }) => app.isActive());
    // The card takes the keys before the switch window hides: watched from the main process.
    await app.evaluate(
      ({ BrowserWindow }, ids) => {
        const card = BrowserWindow.fromId(ids.card);
        const sw = BrowserWindow.fromId(ids.palette);
        globalThis.switchHandoff = null;
        sw.once('hide', () => {
          globalThis.switchHandoff = {
            cardFocused: card.isFocused(),
            cardVisible: card.isVisible(),
          };
        });
        globalThis.cardAppFocusCalls = 0;
      },
      {
        card: await (await app.browserWindow(restored)).evaluate((w) => w.id),
        palette: await pw.evaluate((w) => w.id),
      },
    );
    await palette.evaluate(() => window.office.quickSwitch.select('codex:codex-test'));
    await expect.poll(() => pw.evaluate((w) => w.isVisible())).toBe(false);
    const rw = await app.browserWindow(restored);
    await expect.poll(() => rw.evaluate((w) => w.isVisible() && w.isFocused())).toBe(true);
    const handoff = await app.evaluate(() => globalThis.switchHandoff);
    assert.deepEqual(
      handoff,
      { cardFocused: true, cardVisible: true },
      'the card has the keys before the switch window goes',
    );
    if (appActive) {
      assert.ok(
        (await appFocusCalls()) > 0,
        'a keyboard choice keeps the active app active though a window may be on another Space',
      );
      assert.equal(await app.evaluate(({ app }) => app.isActive()), true, 'the app stays active');
      quickSwitchKeep = true;
    } else console.log('quick switch keep-active skipped: the app was not active on this runner');
    // The caret is in the chosen colleague's message box.
    await expect(restored.locator('.card-composer textarea')).toBeFocused();
    // The focus log names the keyboard choice (a packaged app writes it).
    if (await app.evaluate(({ app }) => app.isPackaged)) {
      const log = await app.evaluate(({ app }) => app.getPath('logs'));
      const { readFile } = await import('node:fs/promises');
      const lines = async () =>
        (await readFile(path.join(log, 'card-focus.log'), 'utf8').catch(() => ''))
          .split('\n')
          .filter(Boolean);
      // Printed on failure: what the card did log, so the cause is in the run's output.
      const tail = async () => (await lines()).slice(-12).join('\n');
      await expect
        .poll(async () => (await lines()).some((line) => line.includes('"event":"switch"')), {
          timeout: 8_000,
        })
        .toBe(true)
        .catch(async (error) => {
          console.log('card focus log at failure:', log, '\n' + (await tail()));
          throw error;
        });
      const line = (await lines()).filter((l) => l.includes('"event":"switch"')).at(-1);
      console.log('quick switch focus line:', line);
      const elsewhere = await app.evaluate(() => globalThis.bigOfficeElsewhere);
      console.log('big office events held back during the switch:', JSON.stringify(elsewhere));
      // Kept active by the choice itself, the old Space guess notwithstanding.
      if (quickSwitchKeep === true)
        assert.match(
          line,
          /"kept":true/,
          `the keyboard choice kept the active app active (big office ${JSON.stringify(elsewhere)})`,
        );
    }
    await app.evaluate(() => globalThis.bigOfficeBack?.());
    // A cold card: with no preview window to reuse (the open one pinned), the choice makes a new
    // window and waits for it to load. The switch window keeps the keys meanwhile and goes only
    // once the new card asked for them.
    await restored.evaluate(() => window.office.card('pin-on'));
    await expect(restored.locator('.card-head .card-pin')).toHaveAttribute('aria-pressed', 'true');
    // The same switch window, kept hidden since: shown again.
    await dock2.evaluate(() => window.office.quickSwitch.open());
    await expect.poll(() => pw.evaluate((w) => w.isVisible() && w.isFocused())).toBe(true);
    await app.evaluate(
      ({ BrowserWindow }, id) => {
        const sw = BrowserWindow.fromId(id);
        globalThis.switchHandoff = null;
        sw.once('hide', () => {
          const key = BrowserWindow.getFocusedWindow();
          globalThis.switchHandoff = {
            cardKey: !!key && key !== sw && key.webContents.getURL().endsWith('#card'),
          };
        });
      },
      await pw.evaluate((w) => w.id),
    );
    const [cold] = await Promise.all([
      app.waitForEvent('window'),
      palette.evaluate(() => window.office.quickSwitch.select('claude:claude-test')),
    ]);
    await cold.locator('.inspector-card').waitFor();
    await expect(cold.locator('.card-composer textarea'))
      .toBeFocused()
      .catch(async (error) => {
        // What the app and the card focus log said, so the cause is in the run's output.
        const state = await app.evaluate(({ app, BrowserWindow }) => ({
          active: app.isActive(),
          key: BrowserWindow.getFocusedWindow()?.webContents.getURL().split('#')[1] ?? null,
        }));
        // What has the caret in the card instead, and whether its page has the focus at all.
        const page = await cold
          .evaluate(() => {
            const el = document.activeElement;
            const name = !el
              ? null
              : el === document.body
                ? 'body'
                : `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList]
                    .map((c) => `.${c}`)
                    .join('')}`;
            const box = document.querySelector('.card-composer .terminal-send textarea');
            return {
              activeElement: name,
              hasFocus: document.hasFocus(),
              visibility: document.visibilityState,
              box: !box ? null : { disabled: box.disabled, shown: box.getClientRects().length > 0 },
            };
          })
          .catch((e) => ({ error: e.message }));
        console.log('cold card focus failed:', JSON.stringify(state), JSON.stringify(page));
        if (await app.evaluate(({ app }) => app.isPackaged)) {
          const log = await app.evaluate(({ app }) => app.getPath('logs'));
          const { readFile } = await import('node:fs/promises');
          const text = await readFile(path.join(log, 'card-focus.log'), 'utf8').catch(() => '');
          console.log('card focus log at failure:\n' + text.split('\n').slice(-15).join('\n'));
        }
        throw error;
      });
    await expect.poll(() => pw.evaluate((w) => w.isVisible())).toBe(false);
    const cw = await app.browserWindow(cold);
    await expect.poll(() => cw.evaluate((w) => w.isVisible() && w.isFocused())).toBe(true);
    assert.deepEqual(
      await app.evaluate(() => globalThis.switchHandoff),
      { cardKey: true },
      'a cold card has the keys before the switch window goes',
    );
    // The next to-do (#574), through the command, as its global shortcut is not held in a test run:
    // the one session that asks something opens as a chosen one does, whoever else is listed.
    await jsonl(path.join(sources.claude, 'projects', 'demo', 'asks.jsonl'), asking());
    await expect
      .poll(
        () =>
          dock2.evaluate(async () => {
            const { sessions } = await window.office.snapshot();
            return sessions.find((s) => s.id === 'claude:asks-test')?.status;
          }),
        { timeout: 20_000 },
      )
      .toBe('call');
    await dock2.evaluate(() => window.office.quickSwitch.open());
    await expect.poll(() => pw.evaluate((w) => w.isVisible() && w.isFocused())).toBe(true);
    await palette.evaluate(() => window.office.quickSwitch.command('next-todo'));
    await expect
      .poll(async () => {
        for (const p of app.windows().filter((p) => p.url().endsWith('#card')))
          if ((await visible(p)) && (await p.getByText(QUESTION).count())) return true;
        return false;
      })
      .toBe(true);
    await expect.poll(() => pw.evaluate((w) => w.isVisible())).toBe(false);
    nextTodo = true;
    await app.evaluate(() => {
      globalThis.bigOfficeBack?.();
      delete globalThis.agentOfficeOnScreen;
    });
    await mw2.evaluate((w) => w.hide());
    quickSwitchFocus = true;
  }
  console.log(
    JSON.stringify({
      ok: true,
      independentCards: true,
      pinnedReuse: true,
      blurIsolation: true,
      draftIsolation: true,
      positionRestart: true,
      pinnedRestore: true,
      restoredFocus: true,
      positionOff: true,
      ipcIsolation: true,
      bookmarkFocus: true,
      uniquePinnedTarget: true,
      quickSwitchFocus,
      quickSwitchKeep,
      nextTodo,
      briefBesideCard: side,
    }),
  );
} finally {
  if (app) await app.close();
  await rm(temp, { recursive: true, force: true });
}
