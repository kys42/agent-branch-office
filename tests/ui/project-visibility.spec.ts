import { test, expect } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import { projectHidden } from '../../src/shared/project-visibility';

test('Records keeps a legacy name rule while revealing only one namesake, without exposing paths in privacy mode', async ({
  page,
}) => {
  const state = demoSnapshot();
  const choices = ['alpha', 'beta'].map((hint, i) => ({
    id: String(i + 1).repeat(64),
    project: 'api',
    hint,
  }));
  const sessions = choices.map((choice, i) => ({
    ...state.sessions[i],
    project: 'api',
    projectScopeId: choice.id,
  }));
  state.preferences.excludedProjects = ['api'];
  await page.route('**/api/rpc', async (route) => {
    const { method, args } = route.request().postDataJSON();
    if (method === 'projectChoices') return route.fulfill({ json: { result: choices } });
    if (method === 'quotas') return route.fulfill({ json: { result: [] } });
    if (method === 'preferences') {
      Object.assign(state.preferences, args[0]);
      state.version++;
    }
    state.sessions = sessions.filter((s) => !projectHidden(s, state.preferences));
    return route.fulfill({ json: { result: state } });
  });
  await page.goto('/?lang=ko');
  await page.getByRole('button', { name: '연결과 설정', exact: true }).click();
  await page.getByRole('tab', { name: '기록', exact: true }).click();
  const panel = page.locator('.scope-settings');
  await expect(panel).toContainText('기록은 계속 수집되며 삭제되지 않아요');
  await expect(panel).toContainText('이름 규칙 해제');
  const a = panel.getByRole('button', { name: /alpha.*api/ });
  const b = panel.getByRole('button', { name: /beta.*api/ });
  await expect(a).toHaveAttribute('aria-pressed', 'true');
  await expect(b).toHaveAttribute('aria-pressed', 'true');
  await b.click();
  await expect(b).toHaveAttribute('aria-pressed', 'false');
  await expect(a).toHaveAttribute('aria-pressed', 'true');
  expect(state.sessions.map((s) => s.id)).toEqual([sessions[1].id]);
  expect(state.preferences.excludedProjects).toEqual(['api']);
  expect(state.preferences.projectVisibility).toEqual([
    { id: choices[1].id, project: 'api', hidden: false },
  ]);
  await page.getByRole('button', { name: '화면 내용 숨기기' }).click();
  await expect(panel).not.toContainText(/alpha|beta|api/);
  await expect(panel.getByRole('button', { name: /프로젝트 · 11111111/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(panel.getByRole('button', { name: /프로젝트 · 22222222/ })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('Sample projects can be hidden and restored without reading the real office', async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route('**/api/rpc', (route) => {
    requests.push(route.request().postDataJSON().method);
    return route.abort();
  });
  await page.goto('/?demo&lang=en');
  await expect(page.locator('.office-pet')).toHaveCount(6);
  await page.getByRole('button', { name: 'Connections & Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Records', exact: true }).click();
  const section = page.locator('.scope-settings');
  await expect(section).toContainText('Collection continues');
  const api = section.getByRole('button', { name: 'Hide api-server', exact: true });
  await api.click();
  await expect(api).toHaveAttribute('aria-pressed', 'true');
  await api.click();
  await expect(api).toHaveAttribute('aria-pressed', 'false');
  expect(requests).toEqual([]);
});
