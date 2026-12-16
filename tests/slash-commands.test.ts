import test from 'node:test';
import assert from 'node:assert/strict';
import { hash, parseRecords, redact } from '../server/adapters/normalize.js';
import {
  claudeSlashCommand,
  requestCommand,
  typedEvents,
  typedRequest,
} from '../src/shared/claude-commands.js';
import { settleSends, typedRecords, type PendingSend } from '../src/lib/pendingSends.js';
import { retainedConversation } from '../src/shared/conversation.js';
import { messageExcerpt } from '../src/shared/activity.js';
import { localizeSession } from '../src/shared/canonical.js';
import { OfficeStore } from '../server/store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { briefMessages } from '../src/shared/brief.js';
import { noticeCandidates } from '../src/shared/notices.js';
import type { Session } from '../src/shared/types.js';

// Synthetic records in the shapes Claude Code and Codex write (no real transcript): a slash
// command that expands into a prompt is a user record of command tags, followed by the expanded
// prompt as an `isMeta` user record; a local command starts with `<command-name>` instead.
// Relative to the run: the store judges notices by the real clock (old ones are history).
const now = Math.floor(Date.now() / 1000) * 1000;
const at = (n: number) => new Date(now - 60_000 + n * 1000).toISOString();
const base = { sessionId: 'slash-1', cwd: '/tmp/project' };
const claude = {
  provider: 'claude' as const,
  sourcePath: '/test/slash-1.jsonl',
  mtime: now - 60_000,
  now,
};
const user = (uuid: string, n: number, content: unknown, extra: object = {}) => ({
  ...base,
  type: 'user',
  uuid,
  timestamp: at(n),
  message: { role: 'user', content },
  ...extra,
});
const reply = (uuid: string, n: number, text: string) => ({
  ...base,
  type: 'assistant',
  uuid,
  timestamp: at(n),
  message: {
    id: `m-${uuid}`,
    role: 'assistant',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text }],
  },
});
const ARGS =
  'exp 관련 실험 노트 구조 만들어져있는데 이 점수도 추가할까? 하이브리드 1순위 이거만 넣으면될듯';
const invoked = (name: string, args: string, sep = ' ') =>
  `<command-message>${name}</command-message>${sep}<command-name>/${name}</command-name>${sep}<command-args>${args}</command-args>`;
const skillBody = (uuid: string, n: number) =>
  user(
    uuid,
    n,
    [
      {
        type: 'text',
        text: 'Base directory for this skill: /skills/work-manager\n\n# Work manager\nSteps …',
      },
    ],
    { isMeta: true },
  );
const requests = (s: Session) => s.events.filter((e) => e.kind === 'user');
const TAGS = /<\/?command-(?:message|name|args)>/;

test('claudeSlashCommand reads a prompt command back to what was typed', () => {
  assert.deepEqual(claudeSlashCommand(invoked('work-manager', ARGS)), {
    command: '/work-manager',
    args: ARGS,
    text: `/work-manager ${ARGS}`,
    local: false,
  });
  // Without arguments, on separate lines, an empty args tag or none at all.
  for (const record of [
    invoked('review', '', '\n'),
    '<command-message>review</command-message>\n<command-name>/review</command-name>',
  ])
    assert.deepEqual(claudeSlashCommand(record), {
      command: '/review',
      args: '',
      text: '/review',
      local: false,
    });
  // An older record names the command in its message only.
  assert.equal(
    claudeSlashCommand('<command-message>review is running…</command-message>')?.text,
    '/review',
  );
  // A plugin skill keeps its namespace; arguments spanning lines stay whole.
  assert.equal(
    claudeSlashCommand(invoked('codex:rescue', 'fix it\nplease'))?.text,
    '/codex:rescue fix it\nplease',
  );
  // A local command is recognised as one (the ingest shows it as a line, not a request).
  assert.equal(
    claudeSlashCommand('<command-name>/model</command-name><command-args>opus</command-args>')
      ?.local,
    true,
  );
});

test('Text that only mentions the tags is not a command and stays as written', () => {
  for (const text of [
    'Why does <command-name>/x</command-name> show up in my chat?',
    `${invoked('review', '#1')} and also check the docs`,
    '<command-message>review</command-message><b>bold</b>',
    '<command-name></command-name>',
    '<command-message>a</command-message><command-message>b</command-message>',
    '<command-args>only args</command-args>',
    'a < b and c > d',
    '<command-name>/review',
  ]) {
    assert.equal(claudeSlashCommand(text), undefined, text);
    assert.equal(typedRequest(text), text);
  }
  // A local command's record is left to the local-command path.
  const local = '<command-name>/usage</command-name><command-args></command-args>';
  assert.equal(typedRequest(local), local);
});

test('A skill invoked with arguments is one request shown as typed, with its command apart', () => {
  const s = parseRecords(
    [
      user('u1', 0, 'Fix the flaky test'),
      reply('a1', 1, 'Fixed it.'),
      user('u2', 30, invoked('work-manager', ARGS)),
      skillBody('u3', 30),
    ],
    claude,
  );
  const asked = requests(s);
  assert.deepEqual(
    asked.map((e) => e.text),
    ['Fix the flaky test', `/work-manager ${ARGS}`],
  );
  assert.equal(asked[1].command, '/work-manager');
  assert.equal(asked[0].command, undefined);
  // The expanded skill body is never a request, and no tag reaches any text.
  assert.ok(!s.events.some((e) => /Base directory for this skill/.test(e.text)));
  assert.ok(!s.events.some((e) => TAGS.test(e.text)));
  assert.equal(s.observedStatus, 'think');
  assert.equal(s.activity?.text, `/work-manager ${ARGS}`);
  // Notices and the brief read the same words.
  const notices = noticeCandidates(s, now).filter((n) => n.kind === 'request');
  assert.ok(notices.length > 0);
  assert.ok(notices.every((n) => !TAGS.test(n.text)));
  assert.ok(notices.some((n) => n.text.startsWith('/work-manager exp')));
  assert.deepEqual(
    briefMessages(s.events)
      .filter((e) => e.kind === 'user')
      .map((e) => e.text),
    ['Fix the flaky test', `/work-manager ${ARGS}`],
  );
  // The conversation's chip: the command, then its words.
  assert.deepEqual(requestCommand(asked[1]), { command: '/work-manager', args: ARGS });
  assert.equal(requestCommand(asked[0]), undefined);
});

test('A command without arguments opening a session titles it as typed', () => {
  const s = parseRecords([user('u1', 0, invoked('review', '', '\n')), skillBody('u2', 0)], claude);
  assert.deepEqual(
    requests(s).map((e) => [e.text, e.command]),
    [['/review', '/review']],
  );
  assert.equal(s.title, '/review');
  assert.deepEqual(requestCommand(requests(s)[0]), { command: '/review', args: '' });
});

test('A local command and its output still show as a line, never a request', () => {
  const s = parseRecords(
    [
      user('u1', 0, 'Fix the flaky test'),
      reply('a1', 1, 'Fixed it.'),
      user('u2', 30, '<command-name>/usage</command-name>\n<command-args></command-args>'),
      user('o1', 30, '<local-command-stdout>Session: 12%</local-command-stdout>'),
    ],
    claude,
  );
  assert.deepEqual(
    requests(s).map((e) => e.text),
    ['Fix the flaky test'],
  );
  assert.ok(!s.events.some((e) => /local-command|Session: 12%/.test(e.text) || TAGS.test(e.text)));
  assert.ok(!s.events.some((e) => e.command));
});

test('A message that only mentions the tags stays the person’s words', () => {
  const text = 'Why does <command-name>/x</command-name> show up in my chat?';
  const s = parseRecords([user('u1', 0, text)], claude);
  assert.deepEqual(
    requests(s).map((e) => [e.text, e.command]),
    [[text, undefined]],
  );
  assert.equal(requestCommand(requests(s)[0]), undefined);
});

const send = (id: string, text: string, sentAt: number): PendingSend => ({
  id,
  sessionId: 's1',
  text,
  at: sentAt,
});

test('A slash command sent from the card settles against its recorded request', () => {
  const sent = Date.parse(at(29));
  const s = parseRecords(
    [user('u2', 30, invoked('work-manager', ARGS)), skillBody('u3', 30)],
    claude,
  );
  const typed = `/work-manager  ${ARGS.replace(' 1순위', '\n1순위')}`;
  assert.deepEqual(
    settleSends([send('p', typed, sent)], 's1', s.events, new Set(), sent + 2000),
    [],
  );
  // A Claude record still in tags (stored by an older version, or a peer's) settles it too;
  // another agent's words are never read as Claude's tags.
  const raw = [
    { id: 'raw', kind: 'user', text: invoked('work-manager', ARGS, '\n'), at: sent + 1000 },
  ];
  const settle = (events: typeof raw) =>
    settleSends([send('p', `/work-manager ${ARGS}`, sent)], 's1', events, new Set(), sent + 2000)
      .length;
  assert.equal(settle(typedRecords(raw, 'claude')), 0);
  assert.equal(settle(typedRecords(raw, 'codex')), 1);
  assert.equal(settle(raw), 1);
  // Another command or other arguments do not.
  for (const other of [invoked('review', ARGS), invoked('work-manager', 'exp 다른 말')])
    assert.equal(settle(typedRecords([{ ...raw[0], text: other }], 'claude')), 1);
});

test('A Claude record still in tags reads as typed in the conversation, copies included', () => {
  const tagged = {
    id: 'raw',
    kind: 'user' as const,
    text: invoked('work-manager', ARGS, '\n'),
    at: now,
  };
  const [typed] = typedEvents([tagged], 'claude');
  assert.deepEqual(typed, { ...tagged, text: `/work-manager ${ARGS}`, command: '/work-manager' });
  assert.deepEqual(requestCommand(typed), { command: '/work-manager', args: ARGS });
  // Another agent's words, a local command and a reply stay as written.
  const local = { ...tagged, text: '<command-name>/usage</command-name>' };
  const replied = { ...tagged, kind: 'assistant' };
  for (const [events, provider] of [
    [[tagged], 'codex'],
    [[local], 'claude'],
    [[replied], 'claude'],
  ] as const)
    assert.equal(typedEvents([...events], provider)[0], events[0]);
  // The conversation the card and bookmarks read (excerpts included) gets the typed form.
  const notice = {
    id: 's::kept',
    sessionId: 's',
    eventId: 'kept',
    kind: 'request' as const,
    text: invoked('review', '#3'),
    at: now - 1000,
    receivedAt: now,
    version: 'v',
    seenAt: null,
    viewedAt: null,
    dismissedAt: null,
    resolvedAt: null,
    bootstrap: false,
  };
  assert.deepEqual(
    retainedConversation([{ ...tagged, sourceRef: 'x' }], [notice], 'claude').map((e) => [
      e.text,
      e.command,
    ]),
    [
      ['/review #3', '/review'],
      [`/work-manager ${ARGS}`, '/work-manager'],
    ],
  );
  // Only a request; a recorded command must lead the text it belongs to.
  assert.equal(
    requestCommand({ kind: 'assistant', text: '/review', command: '/review' }),
    undefined,
  );
  for (const text of ['see /review', '/reviewer x'])
    assert.equal(requestCommand({ kind: 'user', text, command: '/review' }), undefined);
});

test('A skill file Codex expands into the turn is not a request', () => {
  const codex = { provider: 'codex' as const, sourcePath: '/test/c.jsonl', mtime: now, now };
  const record = (payload: object, offset: number) => ({
    type: 'response_item',
    payload,
    timestamp: new Date(now - 10_000 + offset).toISOString(),
  });
  const said = (text: string, offset: number) =>
    record({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }, offset);
  const s = parseRecords(
    [
      said('Use the release skill for 1.2', 0),
      said(
        '<skill>\n<name>release</name>\n<path>/skills/release/SKILL.md</path>\nSteps …\n</skill>',
        1,
      ),
    ],
    codex,
  );
  assert.deepEqual(
    requests(s).map((e) => e.text),
    ['Use the release skill for 1.2'],
  );
  assert.equal(s.title, 'Use the release skill for 1.2');
  // Words that merely start by naming the tag are still the person's.
  for (const text of ['<skill> 태그가 왜 대화에 보여?', '<skill>Summarize this report</skill>']) {
    const asked = parseRecords([said(text, 0)], codex);
    assert.deepEqual(
      requests(asked).map((e) => e.text),
      [text],
    );
  }
});

test('A command name holding a secret is kept only as redacted', () => {
  const secret = 'ghp_abcdefghijklmnop1234567890';
  const s = parseRecords([user('u1', 0, invoked(secret, 'go'))], claude);
  const [asked] = requests(s);
  assert.equal(asked.command, redact(`/${secret}`));
  assert.doesNotMatch(JSON.stringify(s.events), new RegExp(secret));
  assert.deepEqual(requestCommand(asked), { command: redact(`/${secret}`), args: 'go' });
});

test('A long command title is redacted whole before it is cut', () => {
  // A token straddling the 140-character cut would leave a prefix too short to redact.
  const token = 'ghp_abcdefghijklmnop1234567890';
  const args = `${'x'.repeat(140 - '/deploy '.length - 6)} ${token}`;
  const s = parseRecords([user('u1', 0, invoked('deploy', args))], claude);
  assert.doesNotMatch(s.title, /ghp_/);
  assert.ok(s.title.startsWith('/deploy x'));
});

test('A retained notice an older version kept for a Codex skill file is not a request', () => {
  const notice = (id: string, text: string) => ({
    id: `s::${id}`,
    sessionId: 's',
    eventId: id,
    kind: 'request' as const,
    text,
    at: now,
    receivedAt: now,
    version: 'v',
    seenAt: null,
    viewedAt: null,
    dismissedAt: null,
    resolvedAt: null,
    bootstrap: false,
  });
  const kept = [
    notice('skill', '<skill> <name>release</name> <path>/skills/release/SKILL.md</path> Steps…'),
    notice('asked', '<skill> 태그가 왜 대화에 보여?'),
  ];
  assert.deepEqual(
    retainedConversation([], kept, 'codex').map((e) => e.text),
    ['<skill> 태그가 왜 대화에 보여?'],
  );
  // Another agent's person may paste a skill file: theirs stays.
  assert.equal(retainedConversation([], kept, 'claude').length, 2);
  // Words after a whole skill file are a request, cut short or not.
  for (const text of [
    '<skill><name>x</name><path>y</path></skill> please explain…',
    `<skill><name>x</name><path>y</path></skill> ${'more '.repeat(10)}…`,
  ])
    assert.equal(retainedConversation([], [notice('after', text)], 'codex').length, 1);
  // An older peer's event of the same file is not a request either; the person's words stay.
  const skillEvent = {
    id: 'peer',
    kind: 'user' as const,
    at: now,
    sourceRef: '',
    text: '<skill>\n<name>x</name>\n<path>/p/SKILL.md</path>\nbody\n</skill>',
  };
  const said = { ...skillEvent, id: 'said', text: 'Use x' };
  assert.deepEqual(
    retainedConversation([skillEvent, said], [], 'codex').map((e) => e.id),
    ['said'],
  );
  assert.equal(retainedConversation([skillEvent, said], [], 'claude').length, 2);
  // A whole excerpt is dropped only when it is the whole record, words after it are a request.
  const asking = notice('ask', '<skill><name>x</name><path>y</path></skill> followed by this text');
  assert.equal(retainedConversation([], [asking], 'codex').length, 1);
  assert.equal(
    retainedConversation(
      [],
      [notice('whole', '<skill> <name>x</name> <path>y</path> body </skill>')],
      'codex',
    ).length,
    0,
  );
});

for (const name of ['work-manager', 'ghp_abcdefghijklmnop1234567890'])
  test(`Reading /${name.slice(0, 6)}… as typed after an upgrade keeps its receipts, not news again`, () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'office-slash-receipts-'));
    const store = new OfficeStore(dir);
    try {
      const records = [
        user('u1', 0, 'Fix the flaky test'),
        reply('a1', 1, 'Fixed it.'),
        user('u2', 30, invoked(name, ARGS)),
        skillBody('u3', 30),
      ];
      const current = parseRecords(records, claude);
      // What an older version stored: the same record, still in its tags (and redacted).
      const previous = {
        ...current,
        events: current.events.map((e) =>
          e.command ? { ...e, text: redact(invoked(name, ARGS)), command: undefined } : e,
        ),
      };
      store.upsert([previous], 'claude');
      const before = store.noticeList().find((n) => n.eventId === 'u2');
      assert.ok(before && TAGS.test(before.text));
      store.noticeReceipt([before], 'read');
      store.noticeReceipt([before], 'dismiss');
      // The session moved on since (a new revision), read by the upgraded collector.
      store.upsert([{ ...current, revision: `${current.revision}:next` }], 'claude');
      const after = store.noticeList().filter((n) => n.eventId === 'u2');
      assert.equal(after.length, 1);
      // As typed (a hidden name is localized on read), never in tags or with the secret.
      assert.ok(after[0].text.startsWith('/') && after[0].text.endsWith(` ${ARGS}`));
      assert.doesNotMatch(after[0].text, /ghp_|<command-/);
      assert.ok(after[0].seenAt);
      assert.ok(after[0].dismissedAt);
      assert.equal(after[0].receivedAt, before.receivedAt);
    } finally {
      store.close();
      rmSync(dir, { recursive: true });
    }
  });

test('A record without a native id keeps its id when read as typed', () => {
  const tagged = invoked('work-manager', ARGS);
  const { uuid: _, ...bare } = user('u2', 30, tagged);
  const s = parseRecords([bare], claude);
  const [asked] = requests(s);
  assert.equal(asked.text, `/work-manager ${ARGS}`);
  // The id an older version gave it: from the record's own words.
  assert.equal(asked.id, hash(`${Date.parse(at(30))}:user:${tagged}`));
});

test('A long command an older version kept as a cut excerpt still reads as typed', () => {
  const long = `${ARGS} ${'자세히 '.repeat(200)}`;
  const text = messageExcerpt(invoked('work-manager', long), 800);
  assert.ok(text.endsWith('…') && !text.includes('</command-args>'));
  const notice = {
    id: 's::cut',
    sessionId: 's',
    eventId: 'cut',
    kind: 'request' as const,
    text,
    at: now,
    receivedAt: now,
    version: 'v',
    seenAt: null,
    viewedAt: null,
    dismissedAt: null,
    resolvedAt: null,
    bootstrap: false,
  };
  const [e] = retainedConversation([], [notice], 'claude');
  assert.equal(e.command, '/work-manager');
  assert.ok(e.text.startsWith(`/work-manager ${ARGS}`) && e.text.endsWith('…'));
  assert.doesNotMatch(e.text, TAGS);
  // Only an excerpt: a whole message with an unclosed tag stays as written.
  const [typed] = typedEvents([{ kind: 'user', text }], 'claude');
  assert.equal(typed.text, text);
});

test('A cut notice is the only record of a send: it still settles the sent bubble', () => {
  const long = `${ARGS} ${'자세히 '.repeat(200)}`;
  const text = messageExcerpt(invoked('work-manager', long), 800);
  const sent = now - 5000;
  const recorded = [{ id: 'cut', kind: 'user', text, at: now, excerpt: true }];
  const left = settleSends(
    [send('p', `/work-manager ${long}`, sent)],
    's1',
    typedRecords(recorded, 'claude'),
    new Set(),
    now + 1000,
  );
  assert.deepEqual(left, []);
});

test('A hidden part of a command name reads the same in its chip and text, in any language', () => {
  const secret = 'ghp_abcdefghijklmnop1234567890';
  const s = parseRecords([user('u1', 0, invoked(secret, 'go'))], claude);
  for (const locale of ['ko', 'en'] as const) {
    const [asked] = requests(localizeSession(s, locale));
    assert.deepEqual(requestCommand(asked), {
      command: asked.text.slice(0, asked.text.length - ' go'.length),
      args: 'go',
    });
  }
  assert.notEqual(
    requests(localizeSession(s, 'en'))[0].command,
    requests(localizeSession(s, 'ko'))[0].command,
  );
});
