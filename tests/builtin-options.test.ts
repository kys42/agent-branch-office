import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_OPTION_KEYS,
  BUILTIN_OPTION_ROWS,
  builtinOptionRows,
  builtinOptionsPatch,
} from '../src/shared/builtin-options.js';
import {
  builtinFoldAsleep,
  builtinSleepChosen,
  builtinSleepOn,
  termRowLine,
} from '../src/shared/term-list.js';

// #535: sleeping idle built-in sessions is on by default; Settings › 내장 터미널 and the terminal
// manager's ⚙ panel draw one list of options from the same preferences.

test('sleeping idle sessions: missing is on, an explicit false stays off', () => {
  assert.equal(builtinSleepChosen(undefined), true);
  assert.equal(builtinSleepChosen({}), true);
  assert.equal(builtinSleepChosen({ builtinTerminalSleep: true }), true);
  assert.equal(builtinSleepChosen({ builtinTerminalSleep: false }), false);
  // It runs only with the built-in terminal on (waking resumes there).
  assert.equal(builtinSleepOn({ builtinTerminal: true }), true);
  assert.equal(builtinSleepOn({ builtinTerminal: true, builtinTerminalSleep: false }), false);
  assert.equal(builtinSleepOn({ builtinTerminal: false }), false);
  assert.equal(builtinSleepOn({}), false);
  assert.equal(builtinSleepOn(undefined), false);
});

test('options rows: the built-in terminal’s own only while it is on, in Settings order', () => {
  assert.deepEqual(builtinOptionRows(undefined), ['term-font-size', 'term-theme']);
  assert.deepEqual(builtinOptionRows({ builtinTerminal: false }), ['term-font-size', 'term-theme']);
  // On with nothing chosen: every row (sleeping on by default shows its minutes).
  assert.deepEqual(builtinOptionRows({ builtinTerminal: true }), [...BUILTIN_OPTION_ROWS]);
  const off = builtinOptionRows({ builtinTerminal: true, builtinTerminalSleep: false });
  assert.equal(off.includes('builtin-terminal-sleep'), true);
  assert.equal(off.includes('builtin-terminal-sleep-minutes'), false);
  const noRestore = builtinOptionRows({
    builtinTerminal: true,
    builtinTerminalRestoreAfterRestart: false,
  });
  assert.equal(noRestore.includes('builtin-terminal-restore'), true);
  assert.equal(noRestore.includes('builtin-terminal-restore-resume'), false);
});

test('a manager patch: built-in terminal options only, at least one, nothing else', () => {
  for (const key of BUILTIN_OPTION_KEYS)
    assert.equal(builtinOptionsPatch({ [key]: undefined }), true, key);
  assert.equal(builtinOptionsPatch({ builtinTerminalWindow: false }), true);
  for (const bad of [
    {},
    { builtinTerminal: true },
    { privacy: true },
    { builtinTerminalSleep: false, locale: 'en' },
    [],
    null,
    undefined,
    'builtinTerminalSleep',
    42,
  ])
    assert.equal(builtinOptionsPatch(bad), false, JSON.stringify(bad));
});

test('folding asleep sessions (#569): missing is on, an explicit false stays off, saved from ⚙', () => {
  assert.equal(builtinFoldAsleep(undefined), true);
  assert.equal(builtinFoldAsleep({}), true);
  assert.equal(builtinFoldAsleep({ builtinTerminalFoldAsleep: true }), true);
  assert.equal(builtinFoldAsleep({ builtinTerminalFoldAsleep: false }), false);
  // A row of the built-in terminal's own options, right after the preview, while it is on.
  const rows = builtinOptionRows({ builtinTerminal: true });
  assert.equal(
    rows.indexOf('builtin-terminal-fold-asleep'),
    rows.indexOf('builtin-terminal-preview') + 1,
  );
  assert.equal(
    builtinOptionRows({ builtinTerminal: false }).includes('builtin-terminal-fold-asleep'),
    false,
  );
  // The manager window may save it (its ⚙ panel), as the other options.
  assert.equal(builtinOptionsPatch({ builtinTerminalFoldAsleep: false }), true);
});

test('the row line (#572): missing or unknown is simple, next to the preview, saved from ⚙', () => {
  assert.equal(termRowLine(undefined), 'simple');
  assert.equal(termRowLine('everything'), 'simple');
  assert.equal(termRowLine('simple'), 'simple');
  assert.equal(termRowLine('detail'), 'detail');
  const rows = builtinOptionRows({ builtinTerminal: true });
  assert.equal(
    rows.indexOf('builtin-terminal-row-line'),
    rows.indexOf('builtin-terminal-preview') - 1,
  );
  assert.equal(
    builtinOptionRows({ builtinTerminal: false }).includes('builtin-terminal-row-line'),
    false,
  );
  assert.equal(builtinOptionsPatch({ builtinTerminalRowLine: 'detail' }), true);
});
