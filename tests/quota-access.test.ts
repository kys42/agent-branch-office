import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { OfficeService } from '../server/service.js';
import { QuotaService } from '../server/quotas.js';
import { accountLookupKey } from '../src/shared/quota-access.js';
import type { Preferences, Provider, ProviderQuota } from '../src/shared/types.js';

const fake = (provider: Provider): ProviderQuota => ({
  provider,
  state: 'ok',
  checkedAt: 123,
  windows: [],
  source: 'synthetic',
  message: '',
});

test('Only a saved opt-in permits reading enabled accounts, independent of collection', async (t) => {
  const calls: Provider[] = [];
  t.mock.method(QuotaService.prototype, 'read', async (provider: Provider) => {
    calls.push(provider);
    return fake(provider);
  });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-quotas-'));
  const data = path.join(dir, 'data');
  let service = new OfficeService(data, dir);
  const change = (patch: Partial<Preferences>) => service.call('preferences', [patch]);
  const read = () => service.call('quotas');
  try {
    assert.equal(accountLookupKey(null), null);
    assert.deepEqual(await read(), []);
    // A returning profile has providers set, no positive choice. Reopening is not an opt-in.
    await change({ enabledProviders: ['codex'], paused: true });
    await service.stop();
    service = new OfficeService(data, dir);
    assert.deepEqual(await read(), []);
    await assert.rejects(service.call('preferences', [{ accountQuotaLookup: 'true' }]));
    assert.deepEqual(await read(), []);
    assert.deepEqual(calls, []);
    await change({ accountQuotaLookup: true });
    assert.deepEqual(await read(), [fake('codex')]);
    assert.deepEqual(calls, ['codex']);
    await service.stop();
    service = new OfficeService(data, dir);
    assert.deepEqual(await read(), [fake('codex')]);
    await change({ privacy: true });
    assert.deepEqual(await read(), []);
    await change({ privacy: false, paused: false, accountQuotaLookup: false });
    assert.deepEqual(await read(), []);
    assert.deepEqual(calls, ['codex', 'codex']);
    assert.equal(service.store.preferences().sessionUsageRanking, true);
  } finally {
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('A late account response is not delivered even if permission is restored before it arrives', async (t) => {
  let finish!: (value: ProviderQuota) => void;
  const pending = new Promise<ProviderQuota>((resolve) => {
    finish = resolve;
  });
  let calls = 0;
  t.mock.method(QuotaService.prototype, 'read', async (provider: Provider) =>
    ++calls === 1 ? pending : fake(provider),
  );
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-quotas-'));
  const service = new OfficeService(path.join(dir, 'data'), dir);
  const change = (patch: Partial<Preferences>) => service.call('preferences', [patch]);
  try {
    await change({ enabledProviders: ['claude'], accountQuotaLookup: true });
    const old = service.call('quotas');
    assert.equal(calls, 1);
    await change({ accountQuotaLookup: false });
    await change({ accountQuotaLookup: true });
    finish(fake('claude'));
    assert.deepEqual(await old, []);
    assert.deepEqual(await service.call('quotas'), [fake('claude')]);
    assert.equal(calls, 2);
  } finally {
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
