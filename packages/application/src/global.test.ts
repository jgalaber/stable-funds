import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import type { WeightsBps } from '@stable-funds/contracts';
import type { LocalBackup } from '@stable-funds/contracts/local';
import { NASDAQ15_CONFIG, NASDAQ15_DCA100_CONFIG, V9_CONFIG } from '@stable-funds/domain';
import { configHash } from '@stable-funds/backtest';
import type { GlobalState, V3Evaluation } from '@stable-funds/global';
import { GLOBAL_WEIGHTS_V1_BPS, GlobalPortfolioEngine, initialGlobalState } from '@stable-funds/global';
import { BrowserStorage } from '@stable-funds/infrastructure';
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
    executionNotBefore: '2026-12-14', nextContributionSession: '2027-01-04', dataStatus: 'CURRENT', signalDetail: null,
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
  it('repairs old satellite dates once, respects signal dates and keeps January locked', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW, evaluation: () => evaluation('2026-12-10', { WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 }) });
    await workspace.mutate(service => service.createMonthlyPlan('2026-12'));
    const original = JSON.parse(workspace.exportJson()) as GlobalBackup;
    const legacy = original.operations.map(o => o.block === 'V3' ? o : { ...o, notBefore: '2027-01-04' });
    await workspace.importJson(JSON.stringify({ ...original, operations: legacy }));
    await workspace.mutate(service => {
      service.updateMonthlyTotal(120000);
      service.refreshPlan('global-2026-12');
    });
    const repaired = state(workspace);
    const active = repaired.operations.filter(o => o.status === 'PENDING');
    expect(active.filter(o => o.block !== 'V3').map(o => [o.asset, o.notBefore])).toEqual([
      ['HEALTHCARE', '2026-12-01'], ['GOLD', '2026-12-01'], ['EUROPE', '2026-12-01'], ['EMERGING_MARKETS', '2026-12-01'], ['BITCOIN', '2026-12-01'],
    ]);
    expect(active.find(o => o.block === 'V3')?.notBefore).toBe('2026-12-14');
    expect(repaired.plans[0]?.totalCents).toBe(100000);
    await workspace.mutate(service => service.refreshPlan('global-2026-12'));
    expect(state(workspace)).toEqual(repaired);
    await workspace.mutate(service => service.createMonthlyPlan('2027-01'));
    const january = state(workspace).operations.filter(o => o.planId === 'global-2027-01');
    expect(january).toHaveLength(6);
    expect(january.filter(o => o.block !== 'V3').every(o => o.notBefore === '2027-01-04')).toBe(true);
    expect(state(workspace).plans[1]?.totalCents).toBe(120000);
  });

  it('restores a V3 DCA100 backup directly into an empty browser, without losing the market store', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW });
    const old = state(workspace);
    const v3 = { ...NASDAQ15_DCA100_CONFIG, monthlyContributionCents: 60000 };
    const backup = { ...old, format: 'stable-funds-global', version: 1, exportedAt: NOW().toISOString(), config: { ...old.config, v3 } };
    await workspace.importJson(JSON.stringify(backup));
    expect(state(workspace).config.v3).toEqual({ ...V9_CONFIG, monthlyContributionCents: 60000 });
    expect(state(await GlobalWorkspace.open({ now: NOW }))).toEqual(state(workspace));
    await BrowserWorkspace.open();
    const before = workspace.exportJson();
    await expect(workspace.importJson(JSON.stringify({ ...backup, config: { ...old.config, v3: { ...v3, nasdaqFloorBps: 5000 } } }))).rejects.toThrow();
    expect(workspace.exportJson()).toBe(before);
  });

  it('upgrades persisted V3 DCA100 once, keeping the monthly budget and the other blocks intact', async () => {
    const storage = await BrowserStorage.open();
    const old = (await storage.loadGlobal()).global;
    const v3 = { ...NASDAQ15_DCA100_CONFIG, monthlyContributionCents: 36000 };
    const legacy = { ...old, stockHandledMonths: ['2026-11'], config: { ...old.config, v3, monthlyTotalCents: 60000 } };
    await storage.commitGlobal(0, legacy);
    const failure = abortGlobalWrites();
    await expect(GlobalWorkspace.open({ now: NOW })).rejects.toThrow();
    expect((await storage.loadGlobal()).global).toEqual(legacy);
    failure.mockRestore();
    const migrated = await GlobalWorkspace.open({ now: NOW });
    expect(state(migrated)).toEqual({ ...legacy, config: { ...legacy.config, v3: { ...V9_CONFIG, monthlyContributionCents: 36000 } } });
    const saved = await storage.loadGlobal();
    await GlobalWorkspace.open({ now: NOW });
    expect(await storage.loadGlobal()).toEqual(saved);
  });

  it('migrates only the current policy while preserving plans, submitted operations and holdings', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW, evaluation: () => ({ ...evaluation('2026-12-10', { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }), executionNotBefore: '2026-12-11' }) });
    await workspace.mutate(service => {
      service.createMonthlyPlan('2026-12');
      const world = service.exportBackup().operations.find(operation => operation.asset === 'WORLD')!;
      service.submitOperation(world.id, { amountCents: 1000, effectiveAt: '2026-12-11' });
      service.recordHolding({ instrumentId: 'world-myinvestor', kind: 'OPENING', investedCents: 50000, valueCents: 60000, effectiveAt: '2026-12-10' });
    });
    const before = state(workspace);
    const legacyConfig = { ...NASDAQ15_CONFIG, initialCapitalCents: before.config.v3.initialCapitalCents, monthlyContributionCents: before.config.v3.monthlyContributionCents };
    await workspace.importJson(JSON.stringify({ ...before, format: 'stable-funds-global', version: 1, exportedAt: NOW().toISOString(), config: { ...before.config, v3: legacyConfig } }));
    const migrated = await GlobalWorkspace.open({ now: NOW });
    const after = state(migrated);
    expect(after.config.v3).toMatchObject({ strategyId: 'V9_CONGELADA_2026-12-13', strategyVersion: '9.0', nasdaqFloorBps: 5000, contributionRiskCapBps: 10000 });
    expect(after.plans).toEqual(before.plans);
    expect(after.operations).toEqual(before.operations);
    expect(after.holdingRecords).toEqual(before.holdingRecords);
    expect(after.valuations).toEqual(before.valuations);
    expect(after.stockReserveCents).toBe(before.stockReserveCents);
    const globalRevision = JSON.parse((await BrowserWorkspace.open()).exportJson()) as LocalBackup;
    expect(globalRevision.portfolios.find(portfolio => portfolio.id === 'GLOBAL_PORTFOLIO_V1')?.configHash).toBe(configHash(after.config.v3));
    const reopened = await GlobalWorkspace.open({ now: NOW });
    expect(state(reopened)).toEqual(after);
  });
  it('preserves legacy V1 allocations on import until explicitly switched', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW, evaluation: () => evaluation('2026-12-10', { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }) });
    await workspace.mutate(service => {
      service.updateAllocationVersion('V1');
      service.createMonthlyPlan('2026-12');
      service.recordHolding({ instrumentId: 'world-myinvestor', kind: 'OPENING', investedCents: 50000, valueCents: 60000, effectiveAt: '2026-12-10' });
    });
    const before = state(workspace);
    const legacy = JSON.parse(workspace.exportJson()) as Record<string, unknown>;
    const legacyConfig = legacy['config'] as Record<string, unknown>;
    const weights = legacyConfig['weightsBps'] as Record<string, unknown>;
    delete legacyConfig['allocationVersion'];
    legacyConfig['weightsBps'] = Object.fromEntries(Object.entries(weights).filter(([block]) => block !== 'EUROPE' && block !== 'EMERGING_MARKETS'));
    for (const plan of legacy['plans'] as Record<string, unknown>[]) {
      delete plan['allocationVersion'];
      const targets = plan['blockTargets'] as Record<string, unknown>;
      plan['blockTargets'] = Object.fromEntries(Object.entries(targets).filter(([block]) => block !== 'EUROPE' && block !== 'EMERGING_MARKETS'));
    }
    await workspace.importJson(JSON.stringify(legacy));
    const restored = state(workspace);
    expect(restored.config.allocationVersion).toBe('V1');
    expect(restored.config.weightsBps).toEqual(GLOBAL_WEIGHTS_V1_BPS);
    expect(restored.plans).toEqual(before.plans);
    expect(restored.operations).toEqual(before.operations);
    expect(restored.holdingRecords).toEqual(before.holdingRecords);
    expect(restored.plans[0]?.allocationVersion).toBe('V1');

    const plan = await workspace.mutate(service => {
      service.updateAllocationVersion('V2');
      return service.createMonthlyPlan('2027-01');
    });
    expect(plan).toMatchObject({ allocationVersion: 'V2', blockTargets: { V3: 60000, STOCK: 13000, HEALTHCARE: 5000, GOLD: 10000, EUROPE: 5000, EMERGING_MARKETS: 5000, BITCOIN: 2000 } });
    const future = state(workspace);
    expect(future.plans.find(item => item.month === '2026-12')).toEqual(before.plans[0]);
    expect(future.operations.filter(item => item.planId === plan.id && item.block === 'EUROPE')).toHaveLength(1);
    expect(future.operations.filter(item => item.planId === plan.id && item.block === 'EMERGING_MARKETS')).toHaveLength(1);
  });
  it('preserves unversioned V1 allocation on startup without touching holdings or V1 plans', async () => {
    const initial = initialGlobalState();
    const v1State = { ...initial, config: { ...initial.config, allocationVersion: 'V1' as const, weightsBps: GLOBAL_WEIGHTS_V1_BPS } };
    const engine = new GlobalPortfolioEngine(v1State, { now: NOW, evaluation: () => evaluation('2026-12-10', { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }) });
    engine.createMonthlyPlan('2026-12');
    engine.recordHolding({ instrumentId: 'world-myinvestor', kind: 'OPENING', investedCents: 50000, valueCents: 60000, effectiveAt: '2026-12-10' });
    const before = engine.exportBackup();
    const legacy = JSON.parse(JSON.stringify(before)) as Record<string, unknown>;
    const config = legacy['config'] as Record<string, unknown>;
    const weights = config['weightsBps'] as Record<string, unknown>;
    delete config['allocationVersion'];
    config['weightsBps'] = Object.fromEntries(Object.entries(weights).filter(([block]) => block !== 'EUROPE' && block !== 'EMERGING_MARKETS'));
    for (const plan of legacy['plans'] as Record<string, unknown>[]) {
      delete plan['allocationVersion'];
      const targets = plan['blockTargets'] as Record<string, unknown>;
      plan['blockTargets'] = Object.fromEntries(Object.entries(targets).filter(([block]) => block !== 'EUROPE' && block !== 'EMERGING_MARKETS'));
    }
    await (await BrowserStorage.open()).commitGlobal(0, legacy as unknown as GlobalState);

    const opened = await GlobalWorkspace.open({ now: NOW, evaluation: () => evaluation('2026-12-10', { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }) });
    const after = state(opened);
    expect(after.config.allocationVersion).toBe('V1');
    expect(after.config.weightsBps).toEqual(GLOBAL_WEIGHTS_V1_BPS);
    expect(after.plans).toEqual(before.plans);
    expect(after.operations).toEqual(before.operations);
    expect(after.holdingRecords).toEqual(before.holdingRecords);
    const persisted = await (await BrowserStorage.open()).loadGlobal();
    expect(persisted.global).toEqual(legacy);
    expect(state(await GlobalWorkspace.open({ now: NOW })).config.allocationVersion).toBe('V1');
  });
  it('keeps an explicitly selected V1 allocation on reopen', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW });
    await workspace.mutate(service => service.updateAllocationVersion('V1'));
    const reopened = await GlobalWorkspace.open({ now: NOW });
    expect(state(reopened).config.allocationVersion).toBe('V1');
  });


  it('corrects stale pending cash allocation on reopen without touching submitted steps', async () => {
    const staleEvaluation = () => ({ ...evaluation('2026-12-10', { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 }), executionNotBefore: '2026-12-11' });
    const workspace = await GlobalWorkspace.open({ now: NOW, evaluation: staleEvaluation });
    await workspace.mutate(service => {
      service.saveInstrument({ id: 'cash-test', asset: 'CASH', name: 'Synthetic money market', isin: 'LU0261952922', entity: 'Test broker', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null });
      service.createMonthlyPlan('2026-12');
      const cash = service.exportBackup().operations.find(operation => operation.asset === 'CASH')!;
      service.submitOperation(cash.id, { amountCents: 60000, effectiveAt: '2026-12-11' });
    });
    const submitted = workspace.service.exportBackup().operations.find(operation => operation.asset === 'CASH')!;
    const current = () => evaluation('2026-12-10', { WORLD: 3750, SP500: 0, NASDAQ: 3750, CASH: 2500 });
    const reopened = await GlobalWorkspace.open({ now: NOW, evaluation: current });
    expect(reopened.service.exportBackup().operations.find(operation => operation.id === submitted.id)).toEqual(submitted);
    const dashboard = reopened.service.getDashboard();
    expect(dashboard.evaluation?.target).toEqual({ WORLD: 3750, SP500: 0, NASDAQ: 3750, CASH: 2500 });
    await reopened.mutate(service => service.refreshPlan('global-2026-12'));
    const corrected = reopened.service.exportBackup();
    expect(corrected.operations.find(operation => operation.id === submitted.id)).toEqual(submitted);
    expect(corrected.operations.filter(operation => operation.status !== 'SUPERSEDED' && operation.block === 'V3').map(operation => [operation.asset, operation.targetCents])).toEqual([['CASH', 60000]]);
    expect(dashboard.plan?.pendingCents).toBe(87000);
  });

  it('round-trips an opening baseline covering existing monthly executions', async () => {
    const options = { now: () => new Date('2026-12-15T12:00:00Z'), evaluation: () => evaluation('2026-12-10', { WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 }) };
    const workspace = await GlobalWorkspace.open(options);
    await workspace.mutate(service => {
      service.createMonthlyPlan('2026-12');
      const world = service.exportBackup().operations.find(operation => operation.asset === 'WORLD')!;
      service.confirmOperation(world.id, { amountCents: 10000, effectiveAt: '2026-12-14' });
      service.recordHolding({ instrumentId: 'world-myinvestor', kind: 'OPENING', investedCents: 50000, valueCents: 60000, effectiveAt: '2026-12-14' });
      service.confirmOperation(world.id, { amountCents: 5000, effectiveAt: '2026-12-14' });
    });
    const previous = state(workspace);
    expect(previous.holdingRecords?.[0]?.coveredExecutionIds).toHaveLength(1);
    expect(workspace.service.getDashboard().holdings[0]).toMatchObject({ investedCents: 55000, valueCents: 65000 });
    expect(workspace.service.getDashboard().performance.contributedCents).toBe(140000);
    await workspace.importJson(workspace.exportJson());
    const reopened = await GlobalWorkspace.open(options);
    expect(state(reopened)).toEqual(previous);
    expect(reopened.service.getDashboard().holdings[0]).toMatchObject({ investedCents: 55000, valueCents: 65000 });
    expect(reopened.service.getDashboard().performance.contributedCents).toBe(140000);
  });

  it('persists opening cost, actual contributions and value-only updates through backup and reload', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW });
    const opening = { instrumentId: 'world-myinvestor', kind: 'OPENING' as const, investedCents: 50000, valueCents: 60000, effectiveAt: '2026-12-09' };
    await Promise.all([
      workspace.mutate(service => service.recordHolding(opening)),
      workspace.mutate(service => service.recordHolding(opening)),
    ]);
    await workspace.mutate(service => service.recordHolding({ ...opening, kind: 'CONTRIBUTION', investedCents: 10000, valueCents: 9900, effectiveAt: '2026-12-10' }));
    await workspace.mutate(service => service.recordHolding({ ...opening, kind: 'VALUATION', investedCents: 0, valueCents: 72000, effectiveAt: '2026-12-11' }));
    const previous = state(workspace);
    expect(previous.holdingRecords).toHaveLength(3);
    expect(workspace.service.getDashboard().holdings[0]).toMatchObject({ investedCents: 60000, valueCents: 72000 });
    expect(workspace.service.getDashboard().performance.contributedCents).toBe(60000);
    await workspace.reload();
    expect(state(workspace)).toEqual(previous);
    await workspace.importJson(workspace.exportJson());
    const reopened = await GlobalWorkspace.open({ now: NOW });
    expect(state(reopened)).toEqual(previous);
    expect(reopened.service.getDashboard().holdings).toEqual(workspace.service.getDashboard().holdings);
  });

  it('accepts old backups without holding records and rejects malformed holding records atomically', async () => {
    const workspace = await GlobalWorkspace.open({ now: NOW });
    const legacy = JSON.parse(workspace.exportJson()) as GlobalBackup;
    delete legacy.holdingRecords;
    await workspace.importJson(JSON.stringify(legacy));
    expect(state(workspace).holdingRecords).toEqual([]);
    await workspace.mutate(service => service.recordHolding({ instrumentId: 'world-myinvestor', kind: 'OPENING', investedCents: 10000, valueCents: 12000, effectiveAt: '2026-12-10' }));
    const previous = state(workspace), backup = JSON.parse(workspace.exportJson()) as GlobalBackup;
    const record = backup.holdingRecords![0]!;
    const invalid = [
      { ...backup, holdingRecords: null },
      { ...backup, holdingRecords: [{ ...record, instrumentId: 'missing' }] },
      { ...backup, holdingRecords: [{ ...record, investedCents: -1 }] },
      { ...backup, holdingRecords: [{ ...record, valueCents: 0.1 }] },
      { ...backup, holdingRecords: [{ ...record, effectiveAt: '2026-02-30' }] },
      { ...backup, holdingRecords: [{ ...record, effectiveAt: '2026-12-12' }] },
      { ...backup, holdingRecords: [{ ...record, kind: 'VALUATION' }] },
      { ...backup, holdingRecords: [{ ...record, coveredExecutionIds: ['missing'] }] },
      { ...backup, holdingRecords: [{ ...record, createdAt: 'not-an-instant' }] },
      { ...backup, holdingRecords: [{ ...record, investedCents: Number.MAX_SAFE_INTEGER + 1 }] },
      { ...backup, holdingRecords: [{ ...record, unknownField: 1 }] },
      { ...backup, holdingRecords: [record, record] },
      { ...backup, holdingRecords: [record, { ...record, id: 'different-id' }] },
      { ...backup, holdingRecords: [record, { ...record, id: 'different-id', valueCents: 13000 }] },
    ];
    for (const candidate of invalid) {
      await expect(workspace.importJson(JSON.stringify(candidate))).rejects.toThrow();
      expect(state(workspace)).toEqual(previous);
    }
    expect(state(await GlobalWorkspace.open({ now: NOW }))).toEqual(previous);
  });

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

    // Keep one asset across the change to exercise its replacement independently of the satellites.
    current = { ...evaluation('2027-01-08', { WORLD: 0, SP500: 5000, NASDAQ: 5000, CASH: 0 }), executionNotBefore: '2027-01-11', nextContributionSession: '2027-02-01' };
    await workspace.mutate(service => service.createMonthlyPlan('2026-12'));
    await workspace.mutate(service => service.createMonthlyPlan('2027-01'));
    const persisted = (await GlobalWorkspace.open(options)).service.exportBackup();
    expect(persisted.plans.map(plan => plan.month)).toEqual(['2026-12', '2027-01']);
    expect(persisted.operations.some(operation => operation.asset === 'NASDAQ' && operation.status === 'SUPERSEDED' && operation.supersededBy !== null)).toBe(true);
    expect(persisted.operations.filter(o => o.planId === 'global-2026-12' && o.block !== 'V3')).toEqual(december.operations.filter(o => o.block !== 'V3'));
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

it('restores sales and linked V9 allocations without duplicating cash and rejects damaged backups', async () => {
  const market = () => evaluation('2026-12-10', { WORLD: 5000, SP500: 0, NASDAQ: 5000, CASH: 0 });
  const workspace = await GlobalWorkspace.open({ now: NOW, evaluation: market });
  const effectiveAt = '2026-12-11', instrumentId = 'bitcoin-etp';
  await workspace.mutate(service => {
    service.recordHolding({ instrumentId, effectiveAt, kind: 'OPENING', investedCents: 4000, valueCents: 9000 });
    service.recordBitcoinSale({ instrumentId, effectiveAt, grossCents: 5000, feesCents: 99, costCents: 2000, taxReserveCents: 500 });
    service.recordValuation({ block: 'BITCOIN', effectiveAt, amountCents: 4000 });
  });
  const snapshot = workspace.exportJson();
  const reopened = await GlobalWorkspace.open({ now: NOW, evaluation: market });
  await reopened.importJson(snapshot);
  const review = reopened.service.getDashboard().bitcoin;
  expect(review).toMatchObject({ cashCents: 4401, valueCents: 4000 });
  expect(review.sales[0]!.orders.map(o => o.targetCents)).toEqual([2201, 2200]);
  for (const patch of [{ bitcoinSaleId: 'missing' }, { remainingCents: 1, targetCents: 1 }, { block: 'GOLD' }]) {
    const bad = JSON.parse(snapshot);
    Object.assign(bad.operations[1], patch);
    await expect(reopened.importJson(JSON.stringify(bad))).rejects.toThrow();
  }
  expect(reopened.service.getDashboard().bitcoin).toEqual(review);
});
