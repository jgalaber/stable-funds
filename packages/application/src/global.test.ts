import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import type { WeightsBps } from '@stable-funds/contracts';
import type { GlobalState, V3Evaluation } from '@stable-funds/global';
import { BrowserWorkspace } from './browser.js';
import { GlobalWorkspace, type GlobalBackup } from './global.js';

const NOW = () => new Date('2026-12-11T12:00:00Z');
function state(workspace: GlobalWorkspace): GlobalState {
  const backup = JSON.parse(workspace.exportJson()) as GlobalBackup;
  const { format, version, exportedAt, ...state } = backup;
  return state;
}
function evaluation(session: string, target: WeightsBps): V3Evaluation {
  return {
    asOf: session, target,
    signal: { id: `signal-${session}`, session, target, reasonCodes: ['TEST_SIGNAL'], configHash: 'global-test-config' },
    executionNotBefore: '2026-12-14', nextContributionSession: '2027-01-04', dataStatus: 'CURRENT',
  };
}
function abortGlobalWrites() {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
    const request = put.apply(this, args);
    if (this.name === 'global') request.onsuccess = () => this.transaction.abort();
    return request;
  });
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('GlobalWorkspace persistence', () => {
  it('survives reload/reopen and persists superseding signals and a new month', async () => {
    let current = evaluation('2026-12-10', { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 });
    const options = { now: NOW, evaluation: () => current };
    const workspace = await GlobalWorkspace.open(options);
    await workspace.mutate(service => service.createMonthlyPlan('2026-12'));
    const december = workspace.service.exportBackup();
    expect(december.plans).toHaveLength(1);
    expect(december.operations.filter(operation => operation.block === 'V3')).toHaveLength(2);
    await workspace.reload();
    expect(workspace.service.exportBackup()).toEqual(december);
    expect(state(await GlobalWorkspace.open(options))).toEqual(december);

    current = { ...evaluation('2027-01-08', { WORLD: 0, SP500: 10000, NASDAQ: 0, CASH: 0 }), executionNotBefore: '2027-01-11', nextContributionSession: '2027-02-01' };
    await workspace.mutate(service => service.createMonthlyPlan('2026-12'));
    await workspace.mutate(service => service.createMonthlyPlan('2027-01'));
    const persisted = (await GlobalWorkspace.open(options)).service.exportBackup();
    expect(persisted.plans.map(plan => plan.month)).toEqual(['2026-12', '2027-01']);
    expect(persisted.operations.some(operation => operation.status === 'SUPERSEDED' && operation.supersededBy !== null)).toBe(true);
    expect(persisted.operations.some(operation => operation.planId === 'global-2027-01' && operation.signalSession === '2027-01-08')).toBe(true);
    expect(persisted.operations.filter(operation => operation.status !== 'SUPERSEDED').every(operation => operation.createdAt)).toBe(true);
  });

  it('keeps memory and durable state unchanged on write failure and permits retry', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW });
    await workspace.mutate(service => service.updateMonthlyTotal(120000));
    const previous = state(workspace);
    const failure = abortGlobalWrites();
    await expect(workspace.mutate(service => service.updateMonthlyTotal(140000))).rejects.toThrow();
    expect(state(workspace)).toEqual(previous);
    expect(state(await GlobalWorkspace.open({ now: NOW }))).toEqual(previous);
    const replacement = JSON.parse(workspace.exportJson()) as GlobalBackup;
    replacement.config = { ...replacement.config, monthlyTotalCents: 160000, v3: { ...replacement.config.v3, monthlyContributionCents: 96000 } };
    await expect(workspace.importJson(JSON.stringify(replacement))).rejects.toThrow();
    expect(state(workspace)).toEqual(previous);
    failure.mockRestore();
    await workspace.importJson(JSON.stringify(replacement));
    expect((await GlobalWorkspace.open({ now: NOW })).service.getConfig().monthlyTotalCents).toBe(160000);
  });

  it('serializes mutations and detects a stale tab until explicit reload', async () => {
    const first = await GlobalWorkspace.open({ now: NOW }), second = await GlobalWorkspace.open({ now: NOW });
    await Promise.all([
      first.mutate(service => service.recordValuation({ block: 'V3', amountCents: 100000, effectiveAt: '2026-12-10' })),
      first.mutate(service => service.recordValuation({ block: 'GOLD', amountCents: 10000, effectiveAt: '2026-12-10' })),
    ]);
    expect(first.service.exportBackup().valuations).toHaveLength(2);
    await expect(second.mutate(service => service.updateMonthlyTotal(140000))).rejects.toMatchObject({ code: 'WORKSPACE_CONFLICT' });
    expect(second.service.exportBackup().valuations).toEqual([]);
    await second.reload();
    await second.mutate(service => service.updateMonthlyTotal(140000));
    const reopened = await GlobalWorkspace.open({ now: NOW });
    expect(reopened.service.exportBackup().valuations).toHaveLength(2);
    expect(reopened.service.getConfig().monthlyTotalCents).toBe(140000);
  });

  it('shares CAS with legacy portfolios without rewriting their inputs', async () => {
    const legacy = await BrowserWorkspace.open();
    await legacy.mutate(service => service.createPortfolio({ id: 'legacy', name: 'Legacy', mode: 'MANUAL', synthetic: true, startSession: '2018-01-02' }));
    const global = await GlobalWorkspace.open({ now: NOW }), staleLegacy = await BrowserWorkspace.open();
    await global.mutate(service => service.updateMonthlyTotal(110000));
    await expect(staleLegacy.mutate(service => service.createPortfolio({ id: 'lost', name: 'Lost update', mode: 'MANUAL', synthetic: true, startSession: '2018-01-02' }))).rejects.toMatchObject({ code: 'WORKSPACE_CONFLICT' });
    await staleLegacy.reload();
    expect(staleLegacy.service.listPortfolios().map(portfolio => portfolio.id)).toEqual(['legacy']);
    await staleLegacy.mutate(service => service.recordLedgerEvent('legacy', { type: 'CONTRIBUTION', idempotencyKey: 'contribution', effectiveAt: '2018-01-02', amountCents: 1000 }));
    await global.reload();
    expect(global.service.getConfig().monthlyTotalCents).toBe(110000);
    expect((await BrowserWorkspace.open()).service.summary('legacy').contributedCents).toBe(1000);
  });

  it('rejects malformed backups atomically and round-trips a validated export', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW });
    await workspace.mutate(service => service.createMonthlyPlan('2026-12'));
    const previous = state(workspace), backup = JSON.parse(workspace.exportJson()) as GlobalBackup;
    expect(backup).toMatchObject({ format: 'stable-funds-global', version: 1, schemaVersion: 1 });
    const brokenReference = { ...backup, plans: backup.plans.map(plan => ({ ...plan, operationIds: ['missing'] })) };
    const invalid = [
      { ...backup, version: 2 },
      { ...backup, config: { ...backup.config, weightsBps: { ...backup.config.weightsBps, V3: 5000 } } },
      { ...backup, instruments: backup.instruments.map((instrument, index) => index === 0 ? { ...instrument, isin: 'INVALID' } : instrument) },
      brokenReference,
      { ...backup, accessToken: 'secret' },
    ];
    for (const candidate of invalid) {
      await expect(workspace.importJson(JSON.stringify(candidate))).rejects.toThrow();
      expect(state(workspace)).toEqual(previous);
      expect(state(await GlobalWorkspace.open({ now: NOW }))).toEqual(previous);
    }
    await workspace.importJson(workspace.exportJson());
    expect(state(await GlobalWorkspace.open({ now: NOW }))).toEqual(previous);
  });
});
