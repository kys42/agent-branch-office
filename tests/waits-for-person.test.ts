import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseRecords } from '../server/adapters/normalize.js';
import { OfficeStore } from '../server/store.js';
import { demoSnapshot } from '../src/lib/demo.js';
import { buildOfficeModel, tallyMembers, waitsForPerson } from '../src/shared/office-model.js';
import { todoQueue } from '../src/shared/todo-walk.js';
import type { Preferences } from '../src/shared/types.js';

const HOUR = 3600_000;
const SECOND = 1000;
const T0 = Date.now();

/** A session's records as Claude Code writes them, ending in a question, an answer or a call. */
function records(id: string, end: 'question' | 'answered' | 'result' | 'work', helperOf?: string) {
  const line = (uuid: string, at: number, type: string, message: object) => ({
    sessionId: helperOf ?? id,
    ...(helperOf ? { agentId: id, isSidechain: true } : {}),
    cwd: '/tmp/wait-project',
    uuid: `${id}-${uuid}`,
    timestamp: new Date(at).toISOString(),
    type,
    message,
  });
  const says = (content: object, stop_reason: string) => ({
    id: `m-${id}`,
    role: 'assistant',
    stop_reason,
    content: [content],
  });
  const ask = line(
    'a',
    T0 - 2 * SECOND,
    'assistant',
    says(
      {
        type: 'tool_use',
        id: `toolu-${id}`,
        name: 'AskUserQuestion',
        input: { questions: [{ question: '어느 색?', options: [{ label: '빨강' }] }] },
      },
      'tool_use',
    ),
  );
  const answer = line('r', T0 - SECOND, 'user', {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: `toolu-${id}`, content: '빨강' }],
  });
  const done = line(
    'd',
    T0 - 2 * SECOND,
    'assistant',
    says({ type: 'text', text: '끝' }, 'end_turn'),
  );
  const runs = line(
    'w',
    T0 - 2 * SECOND,
    'assistant',
    says(
      { type: 'tool_use', id: `toolu-${id}`, name: 'Bash', input: { command: 'ls' } },
      'tool_use',
    ),
  );
  return [
    line('u', T0 - 3 * SECOND, 'user', { role: 'user', content: '색을 골라 주세요' }),
    ...{ question: [ask], answered: [ask, answer], result: [done], work: [runs] }[end],
  ];
}

/** An office the collector filled at `T0`; `at` moves the clock and reads it as the app does. */
async function office(
  sessions: Parameters<typeof records>[],
  run: (o: {
    store: OfficeStore;
    at: (age: number) => ReturnType<typeof buildOfficeModel>;
    id: (native: string) => string;
  }) => void,
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-waits-'));
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const store = new OfficeStore(dir);
  try {
    const parsed = sessions.map((args) =>
      parseRecords(records(...args), {
        provider: 'claude',
        sourcePath: args[2]
          ? `/tmp/wait-project/${args[2]}/subagents/agent-${args[0]}.jsonl`
          : `/tmp/wait-project/${args[0]}.jsonl`,
        mtime: T0,
        now: T0,
      }),
    );
    store.upsert(parsed, 'claude');
    // From the last activity (`updatedAt`), as every time rule counts.
    const last = Math.max(...parsed.map((s) => s.updatedAt));
    run({
      store,
      id: (native) => parsed.find((s) => s.nativeId.includes(native))!.id,
      at: (age) => {
        mock.timers.setTime(last + age);
        return buildOfficeModel(
          {
            ...demoSnapshot(),
            sessions: store.list(),
            preferences: store.preferences() as Preferences,
            noticeStats: undefined,
            notices: store.noticeView().notices,
          },
          Date.now(),
        );
      },
    });
  } finally {
    store.close();
    mock.timers.reset();
    await rm(dir, { recursive: true, force: true });
  }
}
const line = (m: ReturnType<typeof buildOfficeModel>) =>
  todoQueue(m).map(({ group, session }) => `${group} ${session.id}`);

test('a question and a result wait on past the off-duty time, in the lounge; an answered one does not', async () => {
  await office(
    [
      ['asks', 'question'],
      ['done', 'result'],
      ['told', 'answered'],
    ],
    ({ at, id }) => {
      const waiting = [`attention ${id('asks')}`, `results ${id('done')}`];
      const before = at(4 * HOUR - 5 * SECOND);
      assert.deepEqual(
        before.residents.map((s) => s.zone),
        ['office', 'office', 'office'],
      );
      assert.equal(before.view(id('asks'))!.session.status, 'call');
      assert.deepEqual(line(before), waiting);
      const after = at(4 * HOUR + 5 * SECOND);
      assert.deepEqual(
        after.residents.map((s) => s.zone),
        ['waiting', 'waiting', 'waiting'],
      );
      // Its status says gone home: what still waits is the question nobody answered.
      assert.equal(after.view(id('asks'))!.session.status, 'sleep');
      assert.deepEqual(line(after), waiting);
      assert.equal(waitsForPerson(after.view(id('told'))!), false);
      // The to-do groups and the pet's numbers stay the office's (STATUS-POLICY §3).
      assert.equal(tallyMembers(before, 'attention').length, 1);
      assert.equal(tallyMembers(after, 'attention').length, 0);
      assert.equal(after.counts.attention + after.counts.results, 0);
    },
  );
});

test('the off-duty time is the one in the settings', async () => {
  await office([['asks', 'question']], ({ store, at, id }) => {
    store.preferences({ standbyHours: 1 });
    for (const [age, zone] of [
      [HOUR - 5 * SECOND, 'office'],
      [HOUR + 5 * SECOND, 'waiting'],
    ] as const) {
      const view = at(age).view(id('asks'))!;
      assert.equal(view.zone, zone);
      assert.equal(waitsForPerson(view), true);
    }
  });
});

test('once archived, by age or by hand, nobody waits any more', async () => {
  await office(
    [
      ['asks', 'question'],
      ['done', 'result'],
    ],
    ({ store, at, id }) => {
      assert.equal(line(at(7 * 24 * HOUR - 5 * SECOND)).length, 2);
      assert.deepEqual(line(at(7 * 24 * HOUR + 5 * SECOND)), []);
      store.patch(id('asks'), { archived: true });
      assert.deepEqual(line(at(5 * HOUR)), [`results ${id('done')}`]);
    },
  );
});

test('one the person hid stays out, in the office and the lounge', async () => {
  await office([['asks', 'question']], ({ store, at, id }) => {
    store.veil([id('asks')], true, T0);
    for (const age of [HOUR, 5 * HOUR]) {
      const view = at(age).view(id('asks'))!;
      assert.equal(view.group, 'attention');
      assert.equal(waitsForPerson(view), false);
    }
    // Asked after the hiding: back, as in the office.
    store.veil([id('asks')], true, T0 - HOUR);
    assert.equal(waitsForPerson(at(5 * HOUR).view(id('asks'))!), true);
  });
});

/** Claude Code names a session by a UUID: only then is a file below it read as its helper's. */
const LEAD = '6dd9f1ee-30b0-4650-9b8f-6f2961115e8b';

test("a helper's question counts for its colleague too, but only the helper is in line", async () => {
  await office(
    [
      [LEAD, 'work'],
      ['aide', 'question', LEAD],
    ],
    ({ store, at, id }) => {
      const lead = 'claude:' + LEAD;
      const m = at(10 * 60 * SECOND);
      assert.equal(m.view(lead)!.group, 'standby');
      assert.equal(waitsForPerson(m.view(lead)!), true);
      assert.deepEqual(line(m), [`attention ${id('aide')}`]);
      // Gone quiet for the off-duty time beside a colleague still in the office: it waits on.
      store.pin([lead], true);
      const beside = at(4 * HOUR + 5 * SECOND);
      assert.equal(waitsForPerson(beside.view(lead)!), true);
      assert.deepEqual(line(beside), [`attention ${id('aide')}`]);
    },
  );
});
