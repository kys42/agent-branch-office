import test from 'node:test';
import assert from 'node:assert/strict';
import { mainFunction, mainHandler } from './main-source.js';
import {
  colleagueOpensIn,
  planWindows,
  type OfficeWindows,
  type WindowAsk,
} from '../src/shared/dock-pin.js';

/** Both windows after `ask`, as desktop/main.ts carries the plan out. */
function after(ask: WindowAsk, now: OfficeWindows): OfficeWindows {
  const plan = planWindows(ask, now);
  const opens = ask === 'open-office' || ask === 'open-office-beside';
  return {
    pinned: plan.pinned,
    wanted: plan.wanted,
    dock: plan.dock === 'keep' ? now.dock : plan.dock === 'show',
    office: opens || (now.office && plan.office !== 'hide'),
  };
}
const office: OfficeWindows = { pinned: false, wanted: false, dock: false, office: true };
const dock: OfficeWindows = { pinned: false, wanted: true, dock: true, office: false };
const both: OfficeWindows = { pinned: true, wanted: true, dock: true, office: true };

test('unpinned, the dock and the big office take turns as before', () => {
  assert.deepEqual(after('start', office), office, 'only the big office at the start');
  assert.deepEqual(after('open-office', dock), { ...dock, dock: false, office: true });
  const opened = after('open-office', dock);
  for (const ask of ['back-to-dock', 'show-dock', 'close-office'] as const)
    assert.deepEqual(after(ask, opened), dock, ask);
  // The dock was never used, or was hidden: closing the big office brings nothing back.
  assert.deepEqual(after('close-office', office), { ...office, office: false });
  assert.deepEqual(after('hide-dock', dock), { ...dock, wanted: false, dock: false });
  // A summary notification opens the big office beside the dock.
  assert.deepEqual(after('open-office-beside', dock), { ...dock, office: true });
  assert.deepEqual(after('open-office-beside', { ...office, office: false }), office);
});

test('pinned, the dock stays when the big office opens, untouched', () => {
  for (const ask of ['open-office', 'open-office-beside'] as const) {
    assert.deepEqual(after(ask, { ...both, office: false }), both, ask);
    assert.equal(planWindows(ask, both).dock, 'keep', 'not shown over again');
    assert.deepEqual(after(ask, { ...both, dock: false }), both, `${ask}: its window was gone`);
  }
});

test('pinned, only leaving the big office hides it; choosing a look does not', () => {
  const alone = { ...both, office: false };
  assert.deepEqual(after('back-to-dock', both), alone);
  assert.deepEqual(after('close-office', both), alone);
  assert.deepEqual(after('show-dock', both), both);
  assert.deepEqual(after('show-dock', alone), alone, 'nor does it open the big office');
});

test('the pin brings the dock beside the big office, and off puts only the dock away', () => {
  assert.deepEqual(after('pin', office), both);
  assert.deepEqual(after('unpin', both), { ...both, pinned: false, dock: false });
  // Closing the big office then brings the dock back, as ever.
  assert.deepEqual(after('close-office', after('unpin', both)), dock);
  // From the dock alone (or the big office minimized) nothing moves.
  assert.deepEqual(after('pin', dock), { ...dock, pinned: true });
  assert.deepEqual(after('unpin', { ...dock, pinned: true }), dock);
});

test('a pinned dock is back at the start; hiding the dock takes the pin off', () => {
  assert.deepEqual(after('start', { ...office, pinned: true }), both);
  const hidden = after('hide-dock', both);
  assert.deepEqual(hidden, office);
  assert.deepEqual(after('open-office', hidden), office, 'it does not come back by itself');
});

test('a colleague asked for opens once: by the dock, or in the big office it was asked from', () => {
  const at = { pinned: true, dock: true, office: true, fromOffice: false, openInOffice: false };
  assert.equal(colleagueOpensIn(at), 'card');
  assert.equal(colleagueOpensIn({ ...at, fromOffice: true }), 'office');
  assert.equal(colleagueOpensIn({ ...at, openInOffice: true }), 'office');
  // The office remembers its open card while hidden: that one is not in sight.
  assert.equal(colleagueOpensIn({ ...at, office: false, openInOffice: true }), 'card');
  // Unpinned: a card whenever the dock is shown, else the big office, as before.
  for (const fromOffice of [true, false])
    for (const openInOffice of [true, false]) {
      const unpinned = { ...at, pinned: false, fromOffice, openInOffice };
      assert.equal(colleagueOpensIn(unpinned), 'card');
      assert.equal(colleagueOpensIn({ ...unpinned, dock: false }), 'office');
    }
});

test('main tells both windows of the pin, and shows the dock without touching the big office', () => {
  const did: string[] = [];
  const window = (name: string) => ({
    isDestroyed: () => false,
    hide: () => did.push(`hide ${name}`),
    webContents: { send: (channel: string, on: boolean) => did.push(`${name} ${channel} ${on}`) },
  });
  const arrange = (pinned: boolean, dock: boolean) =>
    mainFunction('arrangeWindows', {
      planWindows,
      dockPinned: pinned,
      petEnabled: dock,
      dockMode: 'row',
      dockShown: () => dock,
      officeShown: () => true,
      saveDockPrefs: () => did.push('save'),
      raiseDock: (mode: string) => did.push(`show dock ${mode}`),
      stopDrag: () => {},
      main: window('office'),
      dock: window('dock'),
    });
  const told = (on: boolean) => [
    'save',
    `office office:dock-pin ${on}`,
    `dock office:dock-pin ${on}`,
  ];
  arrange(false, false)('pin');
  assert.deepEqual(did.splice(0), [...told(true), 'show dock row']);
  arrange(true, true)('unpin');
  assert.deepEqual(did.splice(0), [...told(false), 'hide dock']);
  arrange(true, true)('open-office');
  assert.deepEqual(did.splice(0), []);
  arrange(true, true)('show-dock', 'floor');
  assert.deepEqual(did.splice(0), ['show dock floor']);
  arrange(true, true)('back-to-dock');
  assert.deepEqual(did.splice(0), ['show dock row', 'hide office']);
});

test('only the dock and the big office read or set the pin', () => {
  const asked: string[] = [];
  const [main, dock, card] = ['main', 'dock', 'card'].map((id) => ({ webContents: { id } }));
  const pin = mainHandler('office:dock-pin', {
    trusted: () => {},
    main,
    dock,
    dockPinned: true,
    arrangeWindows: (ask: string) => asked.push(ask),
    m: () => ({ desktop: { untrustedWindow: 'untrusted', badRequest: 'bad' } }),
  });
  assert.equal(pin({ sender: main.webContents }), true);
  void pin({ sender: main.webContents }, true);
  void pin({ sender: dock.webContents }, false);
  assert.deepEqual(asked, ['pin', 'unpin']);
  assert.throws(() => void pin({ sender: card.webContents }, true), /untrusted/);
  assert.throws(() => void pin({ sender: dock.webContents }, 'on'), /bad/);
  assert.equal(asked.length, 2);
});
