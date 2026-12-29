import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PANEL,
  TERM_LIST,
  defaultDock,
  fitPanels,
  fitTermList,
  readWidths,
  readWidthsAt,
  writeWidths,
} from '../src/shared/panel-widths';

test('Saved panel widths keep only sensible numbers, within their limits', () => {
  assert.deepEqual(readWidths(null), {});
  assert.deepEqual(readWidths('not json'), {});
  assert.deepEqual(readWidths('"300"'), {});
  assert.deepEqual(readWidths('{"side":"300px","dock":-5}'), { dock: PANEL.dockMin });
  assert.deepEqual(readWidths('{"side":99999,"dock":512.4}'), { side: PANEL.sideMax, dock: 512 });
  assert.deepEqual(readWidths('{"side":null,"dock":"x"}'), {});
});

test('Dragged widths shrink until the office keeps its room, and the stylesheet rules narrow windows', () => {
  const both = { sidebar: true, dock: true };
  // As saved on a wide screen.
  const wide = fitPanels({ side: 360, dock: 760 }, 1920, both);
  assert.equal(wide.side, 360);
  assert.equal(wide.dock, 760);
  assert.deepEqual(wide.css, { side: 360, dock: 760 });
  // Moved to a laptop: the right column gives way first, the office keeps 480px.
  const laptop = fitPanels({ side: 360, dock: 760 }, 1280, both);
  assert.equal(laptop.dock, 1280 - 360 - PANEL.stageMin);
  assert.equal(laptop.side, 360);
  // Even narrower: both at their minimum rather than none.
  const small = fitPanels({ side: 360, dock: 760 }, 1101, both);
  assert.equal(small.dock, PANEL.dockMin);
  assert.ok(small.side <= 1101 - PANEL.dockMin - PANEL.stageMin || small.side === PANEL.sideMin);
  // The menu folded away: its room goes to the right column.
  const folded = fitPanels({ side: 360, dock: 760 }, 1280, { sidebar: false, dock: true });
  assert.equal(folded.dock, 760);
  assert.equal(folded.side, 0);
  // Narrow windows float the card: nothing overrides the responsive layout.
  assert.deepEqual(fitPanels({ side: 360, dock: 760 }, 1000, both).css, {});
  // Nothing dragged: the defaults, and nothing to override.
  const plain = fitPanels({}, 1440, both);
  assert.equal(plain.dock, defaultDock(1440));
  assert.deepEqual(plain.css, {});
});

test('The terminal list is 248 wide until dragged, and leaves the terminal its room', () => {
  assert.deepEqual(fitTermList(undefined, 960), { width: 248, max: 480 });
  assert.equal(fitTermList(400, 960).width, 400);
  assert.equal(fitTermList(400, 700).width, 700 - TERM_LIST.viewMin);
  assert.deepEqual(fitTermList(400, 560), { width: 200, max: 200 });
  // Narrower than any window of it: never under its least.
  assert.deepEqual(fitTermList(undefined, 300), { width: 200, max: 200 });
  assert.deepEqual(readWidths('{"terms":9999}'), { terms: TERM_LIST.max });
  assert.deepEqual(readWidths('{"terms":10}'), { terms: TERM_LIST.min });
});

test('The office and the terminal manager keep their widths side by side', () => {
  const office = writeWidths(null, 'office', { side: 300, dock: 500 }, 10);
  const both = writeWidths(office, 'terms', { side: 1, terms: 320 }, 20);
  assert.deepEqual(readWidths(both), { side: 300, dock: 500, terms: 320 });
  assert.deepEqual([readWidthsAt(both), readWidthsAt(both, 'terms')], [10, 20]);
  // Put back by the office alone: the list's stays, and the other way round.
  const reset = writeWidths(both, 'office', {}, 30);
  assert.deepEqual(readWidths(reset), { terms: 320 });
  assert.deepEqual([readWidthsAt(reset), readWidthsAt(reset, 'terms')], [30, 20]);
  assert.deepEqual(readWidths(writeWidths(both, 'terms', {}, 30)), { side: 300, dock: 500 });
  // Rubbish before it, or never dragged (no time to compare a reset with).
  assert.deepEqual(readWidths(writeWidths('[1]', 'terms', { terms: 300 }, 0)), { terms: 300 });
  assert.equal(readWidthsAt(writeWidths('nope', 'terms', {}, 0), 'terms'), 0);
});
