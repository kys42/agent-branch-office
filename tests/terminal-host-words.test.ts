import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminal as en } from '../src/shared/i18n/locales/en/terminal.js';
import { terminal as ko } from '../src/shared/i18n/locales/ko/terminal.js';

test('a host already named a terminal is not called one twice', () => {
  assert.equal(ko.placeholder.direct('내장 터미널'), '내장 터미널에 바로 입력돼요');
  assert.equal(ko.placeholder.direct('tmux'), 'tmux 터미널에 바로 입력돼요');
  assert.equal(ko.runningIn('내장 터미널'), '내장 터미널에서 실행 중이에요');
  assert.equal(
    en.placeholder.direct('Built-in terminal'),
    'Typed straight into the Built-in terminal',
  );
  assert.equal(en.runningIn('Orca'), 'Running in a Orca terminal');
});
