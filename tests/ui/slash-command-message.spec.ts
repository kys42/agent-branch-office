import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

// A slash command sent from the card: its record (Claude Code writes it as command tags) shows
// as the command typed, and settles the temporary "sent" bubble.
const ARGS =
  'exp 관련 실험 노트 구조 만들어져있는데 이 점수도 추가할까? 하이브리드 1순위 이거만 넣으면될듯';
const TYPED = `/work-manager ${ARGS}`;

async function office(page: Page) {
  await page.setViewportSize({ width: 480, height: 760 });
  await page.addInitScript((snapshot) => {
    const w = window as any;
    w.snapshot = snapshot;
    w.office = {
      snapshot: async () => structuredClone(snapshot),
      detail: async (id: string) => structuredClone(snapshot.sessions.find((s) => s.id === id)),
      visit: async () => structuredClone(snapshot),
      artifacts: async () => [],
      terminalSend: async () => true,
      terminals: async (ids: string[]) =>
        Object.fromEntries(
          ids.map((id) => [id, { kind: 'orca', status: 'idle', canSend: true, canFocus: true }]),
        ),
      subscribe: (cb: any) => {
        w.publish = () => cb(structuredClone(snapshot));
        return () => {};
      },
      onCard: (cb: any) => {
        w.show = (id: string | null) => cb(id ? { id } : null);
        setTimeout(() => w.show(snapshot.sessions[0].id), 20);
        return () => {};
      },
      card: async (action: string) => {
        if (action === 'close') w.show(null);
      },
      inspectDraft: async () => null,
      send: async () => ({ status: 'sent', message: '보냈어요' }),
    };
    // The record arriving from the transcript, as the ingest or an older peer gives it.
    w.record = (event: { id: string; text: string; command?: string }) => {
      const s = snapshot.sessions[0];
      s.events.push({ at: Date.now(), sourceRef: 'fixture', kind: 'user', ...event });
      s.updatedAt = Date.now();
      snapshot.version++;
      w.publish();
    };
  }, demoSnapshot());
  await page.goto('/#card');
  await expect(page.locator('.terminal-send-chat textarea')).toBeVisible();
}

const input = (page: Page) => page.locator('.terminal-send-chat textarea');

async function sendCommand(page: Page) {
  await input(page).fill(TYPED);
  await input(page).press('Enter');
  await expect(input(page)).toHaveValue('');
  const pending = page.locator('.message-pending');
  await expect(pending).toHaveCount(1);
  await expect(pending).toContainText('보냄 · 대화 기록 확인 중');
}

test('a skill command shows as typed with a command chip and settles the sent bubble', async ({
  page,
}) => {
  await office(page);
  await sendCommand(page);
  // What the ingest records for Claude Code's command tags.
  await page.evaluate(
    ([text]) => (window as any).record({ id: 'slash-1', text, command: '/work-manager' }),
    [TYPED],
  );
  await expect(page.locator('.message-pending')).toHaveCount(0);
  const bubble = page.locator('.conversation-message[data-event-id="slash-1"]');
  await expect(bubble).toHaveCount(1);
  await expect(bubble.locator('.message-command')).toHaveText('/work-manager');
  await expect(bubble.locator('.message-text')).toContainText(ARGS);
  await expect(bubble).not.toContainText('command-');
  await expect(page.locator('.conversation-message').filter({ hasText: ARGS })).toHaveCount(1);
});

test('a record still in command tags shows the command and settles the sent bubble', async ({
  page,
}) => {
  await office(page);
  await sendCommand(page);
  await page.evaluate(
    ([args]) =>
      (window as any).record({
        id: 'slash-raw',
        text: `<command-message>work-manager</command-message> <command-name>/work-manager</command-name> <command-args>${args}</command-args>`,
      }),
    [ARGS],
  );
  await expect(page.locator('.message-pending')).toHaveCount(0);
  const bubble = page.locator('.conversation-message[data-event-id="slash-raw"]');
  await expect(bubble.locator('.message-command')).toHaveText('/work-manager');
  await expect(bubble.locator('.message-text')).toContainText(ARGS);
  await expect(bubble).not.toContainText('command-');
});
