import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ShortcutRecording } from '../desktop/shortcut-recording.js';

function setup() {
  const told: boolean[] = [];
  const recording: ShortcutRecording = new ShortcutRecording(() => told.push(recording.active));
  return { recording, told };
}

test('recording is on from the first page that records to the last that stops', () => {
  const { recording, told } = setup();
  const [office, settings] = [new EventEmitter(), new EventEmitter()];
  recording.set(office, true);
  recording.set(office, true);
  recording.set(settings, true);
  // One page stopping says nothing for the other.
  recording.set(office, false);
  assert.equal(recording.active, true);
  recording.set(settings, false);
  recording.set(settings, false);
  assert.deepEqual(told, [true, false]);
});

for (const gone of ['blur', 'destroyed', 'did-navigate', 'render-process-gone'])
  test(`a page that loses the keys or goes away while recording (${gone}) gives the shortcuts back`, () => {
    const { recording, told } = setup();
    const page = new EventEmitter();
    recording.set(page, true);
    page.emit(gone);
    assert.equal(recording.active, false);
    assert.deepEqual(told, [true, false]);
    // Loaded again in the same window, it can record again, and is watched once.
    recording.set(page, true);
    assert.equal(recording.active, true);
    page.emit(gone);
    assert.deepEqual(told, [true, false, true, false]);
    assert.equal(page.listenerCount(gone), 1);
  });

test('a page that did not record changes nothing by going away', () => {
  const { recording, told } = setup();
  const [office, settings] = [new EventEmitter(), new EventEmitter()];
  recording.set(office, false);
  recording.set(settings, true);
  office.emit('destroyed');
  assert.equal(recording.active, true);
  assert.deepEqual(told, [true]);
});
