import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { demoSnapshot } from '../src/lib/demo.js';
import { sameColleague } from '../src/shared/notify-plan.js';
import type { Session } from '../src/shared/types.js';
import { mainOption, mainTogether } from './main-source.js';
import {
  colleagueOpensIn,
  planWindows,
  type OfficeWindows,
  type WindowAsk,
} from '../src/shared/dock-pin.js';

/** Both windows, the big office as well (`planWindows` never needs to know of it). */
type Both = OfficeWindows & { office: boolean };
/** Both windows after `ask`, as desktop/main.ts carries the plan out. */
function after(ask: WindowAsk, now: Both): Both {
  const plan = planWindows(ask, now);
  const opens = ask === 'open-office' || ask === 'open-office-beside';
  return {
    pinned: plan.pinned,
    wanted: plan.wanted,
    yields: plan.yields,
    dock: plan.dock === 'keep' ? now.dock : plan.dock === 'show',
    office: opens || (now.office && plan.office !== 'hide'),
  };
}
const office: Both = { pinned: false, wanted: false, yields: false, dock: false, office: true };
const dock: Both = { pinned: false, wanted: true, yields: false, dock: true, office: false };
const both: Both = { pinned: true, wanted: true, yields: false, dock: true, office: true };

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
  const off = after('unpin', both);
  assert.deepEqual(after('office-here', off), { ...both, pinned: false, dock: false });
  // Closing the big office then brings the dock back, as ever.
  assert.deepEqual(after('close-office', after('office-here', off)), dock);
  assert.deepEqual(after('pin', dock), { ...dock, pinned: true });
});

test('unpinned with the big office out of sight, the dock stays until it is back', () => {
  const off = after('unpin', { ...both, office: false });
  assert.equal(off.dock, true, 'nothing vanishes in front of the person');
  assert.equal(after('office-here', off).dock, false);
  // Settled otherwise meanwhile: the big office coming back moves nothing.
  for (const ask of ['pin', 'back-to-dock', 'close-office', 'open-office-beside'] as const)
    assert.equal(after('office-here', after(ask, off)).dock, true, ask);
  // And never without the pin just taken off, a summary's big office beside the dock included.
  const beside = { ...dock, office: true };
  assert.deepEqual(after('office-here', beside), beside);
  assert.deepEqual(after('office-here', both), both);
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

/** A window of the app, with what desktop/main.ts asks of one. */
class Win extends EventEmitter {
  shown = true;
  minimized = false;
  sent: string[] = [];
  webContents = {
    id: this,
    send: (channel: string, value: unknown) => void this.sent.push(`${channel} ${value}`),
  };
  isDestroyed = () => false;
  hide = () => void (this.shown = false);
}
/**
 * main's own code over both windows. `officeHere`: the big office is known to be on this desktop
 * (Space); `read`: what the window server says of it, undefined when it cannot be asked.
 */
function desktop({
  pinned = true,
  officeHere = true,
  read = undefined as boolean | undefined,
  selected = null as string | null,
} = {}) {
  const office = new Win();
  const dock = new Win();
  const saved: boolean[] = [];
  const shown = (w: Win) => w.shown && !w.minimized;
  const snapshot = demoSnapshot();
  const [a] = snapshot.sessions;
  const resident = { key: 'r', name: '동료', sessionIds: [a.id, 'run-b'] } as Session['resident'];
  snapshot.sessions = [
    { ...a, resident },
    { ...a, id: 'other', nativeId: 'other' },
  ];
  const delivery = { latest: snapshot };
  let reads = 0;
  let models = 0;
  const went = { foreground: 0, space: 0, active: true };
  let during = () => {};
  const it = mainTogether(
    ['createMain', 'arrangeWindows', 'officeHere', 'placeColleague'],
    {
      main: null,
      dock,
      dockPinned: pinned,
      dockYields: false,
      petEnabled: true,
      dockMode: 'row',
      mainSelected: selected === 'a' ? a.id : selected,
      quitting: false,
    },
    {
      // createMain's window is the office here.
      BrowserWindow: function () {
        return office;
      },
      MAIN_MIN: {},
      path: { join: () => '' },
      root: '',
      index: '',
      __dirname: '',
      quiet: false,
      process: { platform: 'darwin' },
      windowStyle: () => ({}),
      nativeTheme: {},
      ...Object.fromEntries(
        ['dropAppMenu', 'tagWindow', 'secure', 'watch'].map((n) => [n, () => {}]),
      ),
      planWindows,
      colleagueOpensIn,
      sameColleague: (...args: Parameters<typeof sameColleague>) => (
        models++,
        sameColleague(...args)
      ),
      delivery,
      dockShown: () => shown(dock),
      onScreen: shown,
      raiseDock: () => void (dock.shown = true),
      stopDrag: () => {},
      saveDockPrefs: () => void saved.push(true),
      foregroundChanges: () => went.foreground,
      spaceGeneration: () => went.space,
      app: { isActive: () => went.active },
      readSpaces: async (_platform: string, fresh?: boolean) => {
        assert.equal(fresh, true, 'never a list read before the ask');
        reads++;
        const space = went.space;
        await null;
        during();
        // As the real one: a list of the desktop left since is none, and every window counts as
        // away then.
        if (went.space !== space) {
          officeHere = false;
          return null;
        }
        return read === undefined ? null : new Set(read ? [1] : []);
      },
      onThisSpace: (_w: Win, listed: Set<number> | null) => (listed ? listed.has(1) : officeHere),
      trusted: () => {},
      m: () => ({ desktop: { untrustedWindow: 'untrusted', badRequest: 'bad' } }),
    },
    'office:dock-pin',
  );
  Object.assign(office, { loadFile: async () => {} });
  it.createMain();
  return {
    it,
    office,
    dock,
    saved,
    a: a.id,
    reads: () => reads,
    models: () => models,
    snapshot,
    delivery,
    /** What the person does while the window server is read. */
    meanwhile: (what: (went: { foreground: number; space: number; active: boolean }) => void) =>
      void (during = () => what(went)),
    pin: (on?: unknown, from: Win = dock) => it.handler({ sender: from.webContents }, on),
    /** Where `id` opens. */
    /** Where `id` opens; `left`: told that the person left instead. */
    place: async (id: string, fromOffice = false, byClick = false) => {
      let place = 'nowhere';
      it.placeColleague(
        id,
        { fromOffice, byClick, left: () => (place = 'left') },
        (p: string) => (place = p),
      );
      await new Promise((done) => setImmediate(done));
      return place;
    },
  };
}

test('main keeps one pin for both windows and moves only the dock', async () => {
  const { office, dock, saved, pin } = desktop({ pinned: false });
  dock.hide();
  await pin(true, office);
  assert.deepEqual([dock.shown, office.shown], [true, true]);
  assert.equal(await pin(), true);
  // Pressed in the big office, which is in sight then: at once, nothing read.
  void pin(false, office);
  assert.deepEqual([dock.shown, office.shown], [false, true]);
  for (const w of [office, dock])
    assert.deepEqual(w.sent, ['office:dock-pin true', 'office:dock-pin false']);
  assert.equal(saved.length, 2);
  await pin(true, dock);
  await pin(false, dock);
  assert.deepEqual([dock.shown, office.shown], [false, true]);
});

test('a big office restored by the system takes the place of a dock unpinned meanwhile', async () => {
  for (const back of ['restore', 'show', 'focus']) {
    const { office, dock, pin } = desktop();
    office.minimized = true;
    await pin(false);
    assert.equal(dock.shown, true);
    office.minimized = false;
    office.emit(back);
    assert.equal(dock.shown, false, back);
  }
  // Still pinned: both stay.
  const { office, dock } = desktop();
  office.emit('restore');
  assert.equal(dock.shown, true);
});

test('unpinned while the big office is on another desktop, the dock stays until it is in front', async () => {
  for (const away of [{ read: false }, { officeHere: false }]) {
    const { office, dock, pin } = desktop(away);
    await pin(false);
    assert.equal(dock.shown, true);
    assert.equal(await pin(), false);
    office.emit('focus');
    assert.equal(dock.shown, false);
  }
  // Pinned again while it is read where the big office is: it stays.
  const { dock, pin } = desktop({ read: true });
  const off = pin(false);
  await pin(true);
  await off;
  assert.equal(dock.shown, true);
});

test('a colleague is never opened on another desktop: a card by the dock instead', async () => {
  const here = desktop({ read: true, selected: 'a' });
  assert.equal(await here.place('other', true), 'office');
  assert.equal(await here.place(here.a), 'office');
  // Known to be here, but the window server says it was moved away.
  const moved = desktop({ read: false, selected: 'a' });
  assert.equal(await moved.place('other', true), 'card');
  assert.equal(await moved.place(moved.a), 'card');
  // It cannot be read: what is known since the last change of desktop.
  assert.equal(await desktop({ officeHere: false }).place('other', true), 'card');
  assert.equal(await desktop().place('other', true), 'office');
});

test('where the big office is matters beside a pinned dock only: else it opens at once', () => {
  for (const [it, want] of [
    [desktop({ pinned: false, selected: 'a' }), 'card'],
    [desktop(), 'card'],
  ] as const) {
    const places: string[] = [];
    it.it.placeColleague(it.a, {}, (p: string) => places.push(p));
    assert.deepEqual(places, [want]);
    assert.equal(it.reads(), 0);
    if (!it.it.read().dockPinned) assert.equal(it.models(), 0, 'no office model unpinned');
  }
});

test('another run of the colleague open in the big office is the same card', async () => {
  const it = desktop({ read: true, selected: 'a' });
  assert.equal(await it.place('run-b'), 'office');
  assert.equal(await desktop({ read: true, selected: 'run-b' }).place(it.a), 'office');
  assert.equal(await it.place('other'), 'card');
});

test('the person leaves while it is read where the big office is: nothing follows them', async () => {
  const leave = [
    (w: { foreground: number }) => void w.foreground++,
    (w: { space: number }) => void w.space++,
  ];
  for (const read of [true, false])
    for (const away of leave) {
      const it = desktop({ read, selected: 'a' });
      it.meanwhile(away);
      assert.equal(await it.place('other', true), 'left');
      assert.equal(await it.place(it.a), 'left');
    }
});

test('a clicked notification activating the app is not the person leaving', async () => {
  // The click brings the app forward, and once its desktop: read again there.
  const click = (read: boolean) => {
    const it = desktop({ read, selected: 'a' });
    let moved = false;
    it.meanwhile((w) => {
      if (moved) return;
      moved = true;
      w.foreground++;
      w.space++;
    });
    return it;
  };
  const here = click(true);
  assert.equal(await here.place(here.a, false, true), 'office');
  assert.equal(here.reads(), 2);
  const away = click(false);
  assert.equal(await away.place(away.a, false, true), 'card');
  // The desktop keeps changing: not read for ever.
  const it = desktop({ read: true, selected: 'a' });
  it.meanwhile((w) => void w.space++);
  assert.equal(await it.place(it.a, false, true), 'card');
  assert.equal(it.reads(), 2);
  it.meanwhile((w) => (w.foreground++, (w.active = false)));
  assert.equal(await it.place(it.a, false, true), 'left');
});

test('a choice the person left puts the switch window away and opens nothing', () => {
  const did: string[] = [];
  const choose = mainOption('QuickSwitchWindow', 'choose', {
    main: null,
    dock: {},
    placeOf: () => ({}),
    placeColleague: (_id: string, { left }: { left: () => void }) => left(),
    showMain: () => did.push('office'),
    cards: { reveal: () => did.push('card') },
  });
  choose('a', { wanted: () => true, handoff: () => did.push('handoff') }, null);
  assert.deepEqual(did, ['handoff']);
});

test('the office model is read once for a choice, again only when the office changed', async () => {
  const it = desktop({ read: true, selected: 'a' });
  assert.equal(await it.place('run-b'), 'office');
  assert.equal(it.models(), 1);
  // From the big office it opens there whoever is open in it.
  await it.place('other', true);
  assert.equal(it.models(), 1);
  it.meanwhile(() => void (it.delivery.latest = { ...it.snapshot }));
  assert.equal(await it.place('run-b'), 'office');
  assert.equal(it.models(), 3);
});

test('quitting waits for the pin to be saved, but not for a disk that hangs', async () => {
  let saved = false;
  const soon = new Promise<void>((done) =>
    setTimeout(() => {
      saved = true;
      done();
    }, 20),
  );
  await mainTogether(['dockSaved'], { dockSaving: soon }, {}).dockSaved();
  assert.equal(saved, true);
  const hung = new Promise<void>(() => {});
  const left = mainTogether(['dockSaved'], { dockSaving: hung }, {}).dockSaved(20);
  const late = new Promise((done) => setTimeout(done, 1000, 'held'));
  assert.notEqual(await Promise.race([left, late]), 'held');
  // The way out asks for it, before the app really quits.
  const main = readFileSync(new URL('../desktop/main.ts', import.meta.url), 'utf8');
  const quit = main.slice(main.indexOf("app.on('before-quit', (event)"));
  const at = quit.indexOf('dockSaved()');
  assert.ok(at > 0 && at < quit.indexOf('app.quit()'));
});

test('only the dock and the big office read or set the pin', () => {
  const { it, pin } = desktop();
  assert.throws(() => pin(true, new Win()), /untrusted/);
  assert.throws(() => pin('on'), /bad/);
  assert.equal(it.read().dockPinned, true);
});
