import { describe, expect, it } from 'vitest';
import type { WeightsBps } from '@stable-funds/contracts';
import {
  AllocationService, GLOBAL_WEIGHTS_BPS, GLOBAL_WEIGHTS_V1_BPS, GlobalPortfolioEngine, InstrumentRegistry,
  initialGlobalState, type GlobalOperation, type GlobalState, type V3Evaluation,
} from './index.js';

const now = () => new Date('2026-01-20T12:00:00Z');
const target: WeightsBps = { WORLD: 7500, SP500: 0, NASDAQ: 1500, CASH: 1000 };
const evaluation = (weights: WeightsBps | null = target, session = '2026-01-14'): V3Evaluation => ({
  asOf: session, target: weights,
  signal: weights ? { id: `signal-${session}`, session, target: weights, reasonCodes: [], configHash: 'synthetic' } : null,
  executionNotBefore: '2026-01-16', nextContributionSession: '2026-01-16', dataStatus: weights ? 'CURRENT' : 'UNAVAILABLE', signalDetail: null,
});
const engine = (state = initialGlobalState(), value: V3Evaluation | null = evaluation()) => new GlobalPortfolioEngine(state, { now, evaluation: value ?? { asOf: null, target: null, signal: null, executionNotBefore: null, nextContributionSession: '2026-01-16', dataStatus: 'UNAVAILABLE', signalDetail: null } });
function legacyState(): GlobalState {
  const state = initialGlobalState();
  return { ...state, config: { ...state.config, allocationVersion: 'V1', weightsBps: GLOBAL_WEIGHTS_V1_BPS } };
}
const operation = (state: GlobalState, block: string, asset: string): GlobalOperation => {
  const found = state.operations.find(item => item.block === block && item.asset === asset && !['SUPERSEDED', 'CANCELLED', 'FAILED'].includes(item.status));
  if (!found) throw new Error(`Missing ${block}/${asset}`);
  return found;
};
const stockInput = { id: 'apple-test', asset: 'STOCK:AAPL' as const, name: 'Synthetic stock fixture', isin: 'US0378331005', entity: 'Test broker', currency: 'USD' as const, kind: 'STOCK' as const, taxDeferred: false, costBps: 10 };

// All amounts and signals are synthetic accounting fixtures, not market observations.
describe('AllocationService', () => {
  it('keeps frozen weights at 10000 bps and allocates exactly 1000 EUR', () => {
    const allocation = new AllocationService();
    expect(Object.values(GLOBAL_WEIGHTS_BPS).reduce((sum, weight) => sum + weight, 0)).toBe(10000);
    expect(allocation.allocateMonthly(100000)).toEqual({ V3: 60000, STOCK: 13000, HEALTHCARE: 5000, GOLD: 10000, EUROPE: 5000, EMERGING_MARKETS: 5000, BITCOIN: 2000 });
  });
  it('preserves the original 60/18/10/10/2 allocation as V1', () => {
    const allocation = new AllocationService('V1');
    expect(allocation.weightsBps).toEqual(GLOBAL_WEIGHTS_V1_BPS);
    expect(allocation.allocateMonthly(100000)).toEqual({ V3: 60000, STOCK: 18000, HEALTHCARE: 10000, GOLD: 10000, EUROPE: 0, EMERGING_MARKETS: 0, BITCOIN: 2000 });
  });
  it('switches allocation prospectively without changing the existing plan or executions', () => {
    const service = engine(legacyState());
    service.createMonthlyPlan('2026-01');
    const world = operation(service.exportBackup(), 'V3', 'WORLD');
    const submitted = service.submitOperation(world.id, { amountCents: 10000, effectiveAt: '2026-01-16' });
    const before = service.exportBackup();
    service.updateAllocationVersion('V2');
    expect(service.exportBackup().plans).toEqual(before.plans);
    expect(service.exportBackup().operations).toEqual(before.operations);
    expect(service.exportBackup().config.allocationVersion).toBe('V2');
    expect(service.exportBackup().config.weightsBps).toEqual(GLOBAL_WEIGHTS_BPS);
    expect(service.exportBackup().config.v3).toEqual(before.config.v3);

    const plan = service.createMonthlyPlan('2026-01');
    const after = service.exportBackup();
    expect(plan).toMatchObject({ allocationVersion: 'V2', blockTargets: { V3: 60000, STOCK: 13000, HEALTHCARE: 5000, GOLD: 10000, EUROPE: 5000, EMERGING_MARKETS: 5000, BITCOIN: 2000 } });
    expect(after.operations.find(item => item.id === submitted.id)).toEqual(submitted);
    expect(operation(after, 'EUROPE', 'EUROPE').targetCents).toBe(5000);
    expect(operation(after, 'EMERGING_MARKETS', 'EMERGING_MARKETS').targetCents).toBe(5000);
    expect(after.operations.some(item => item.type === 'SALE' || item.type === 'REDEMPTION')).toBe(false);
  });


  it('uses safe largest remainders and changes the V3 budget to exactly 60%', () => {
    const allocation = new AllocationService();
    const result = allocation.allocateMonthly(100001);
    expect(result).toEqual({ V3: 60001, STOCK: 13000, HEALTHCARE: 5000, GOLD: 10000, EUROPE: 5000, EMERGING_MARKETS: 5000, BITCOIN: 2000 });
    expect(Object.values(result).reduce((sum, amount) => sum + amount, 0)).toBe(100001);
    const service = engine();
    const config = service.updateMonthlyTotal(100001);
    expect(config.v3.monthlyContributionCents).toBe(60001);
    expect(allocation.v3Budget(config)).toBe(60001);
    expect(() => allocation.allocateMonthly(-1)).toThrow();
    expect(() => allocation.allocateMonthly(0.5)).toThrow();
  });
});

describe('MonthlyPlanService through GlobalPortfolioEngine', () => {
  it('allocates 100% of new V9 money to target weights and no extra cash in normal markets', () => {
    const service = engine(initialGlobalState(), evaluation({ WORLD: 5000, SP500: 0, NASDAQ: 5000, CASH: 0 }));
    const state = service.exportBackup();
    expect(state.config.v3.strategyId).toBe('V9_CONGELADA_2026-12-13');
    service.createMonthlyPlan('2026-01');
    const planned = service.exportBackup();
    expect(operation(planned, 'V3', 'WORLD').targetCents).toBe(30000);
    expect(operation(planned, 'V3', 'NASDAQ').targetCents).toBe(30000);
    expect(planned.operations.some(item => item.block === 'V3' && item.asset === 'CASH')).toBe(false);
    expect(planned.plans[0]!.totalCents).toBe(100000);
  });


  it('derives one intact V3 core allocation without splitting it or adding another 15%', () => {
    const service = engine();
    const plan = service.createMonthlyPlan('2026-01');
    const state = service.exportBackup();
    const v3 = state.operations.filter(item => item.block === 'V3');
    expect(v3.reduce((sum, item) => sum + item.targetCents, 0)).toBe(60000);
    expect(operation(state, 'V3', 'WORLD').targetCents).toBe(45000);
    expect(operation(state, 'V3', 'NASDAQ').targetCents).toBe(9000);
    expect(operation(state, 'V3', 'CASH').targetCents).toBe(6000);
    expect(v3.filter(item => item.asset === 'NASDAQ')).toHaveLength(1);
    expect(state.operations.filter(item => item.asset === 'NASDAQ')).toHaveLength(1);
    expect(plan).toMatchObject({ allocationVersion: 'V2', blockTargets: { V3: 60000, STOCK: 13000, HEALTHCARE: 5000, GOLD: 10000, EUROPE: 5000, EMERGING_MARKETS: 5000, BITCOIN: 2000 } });
    expect(plan.status).toBe('OPEN');
  });
  it('preserves the plan opening date when the allocation version changes', () => {
    const service = new GlobalPortfolioEngine(initialGlobalState(), {
      now, evaluation: evaluation(), monthOpening: month => `${month}-05`,
    });
    service.updateAllocationVersion('V1');
    service.createMonthlyPlan('2026-02');
    expect(operation(service.exportBackup(), 'HEALTHCARE', 'HEALTHCARE').notBefore).toBe('2026-02-05');
  });


  it('is idempotent by month with stable IDs and no duplicated operations or reserve', () => {
    const service = engine();
    service.createMonthlyPlan('2026-01');
    const first = service.exportBackup();
    service.createMonthlyPlan('2026-01');
    expect(service.exportBackup()).toEqual(first);
    expect(first.plans).toHaveLength(1);
    expect(first.stockReserveCents).toBe(13000);
    expect(first.operations.filter(item => item.asset === 'NASDAQ')).toHaveLength(1);
  });

  it('supersedes only pending operations on a new signal and preserves submitted commitments', () => {
    const service = engine(initialGlobalState(), evaluation({ WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 }));
    service.createMonthlyPlan('2026-01');
    const world = operation(service.exportBackup(), 'V3', 'WORLD');
    service.submitOperation(world.id, { amountCents: 60000, effectiveAt: '2026-01-16', notes: 'sent' });
    const submitted = service.exportBackup().operations.find(item => item.id === world.id)!;
    const submittedEngine = new GlobalPortfolioEngine(service.exportBackup(), { now, evaluation: evaluation({ WORLD: 0, SP500: 0, NASDAQ: 10000, CASH: 0 }) });
    submittedEngine.createMonthlyPlan('2026-01');
    expect(submittedEngine.exportBackup().operations.find(item => item.id === world.id)).toEqual(submitted);
    expect(submittedEngine.exportBackup().operations.filter(item => item.asset === 'NASDAQ')).toHaveLength(0);

    const second = engine(initialGlobalState(), evaluation({ WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 }, '2026-01-13'));
    second.createMonthlyPlan('2026-01');
    const pending = operation(second.exportBackup(), 'V3', 'WORLD');
    second.createMonthlyPlan('2026-01');
    expect(second.exportBackup().operations.find(item => item.id === pending.id)).toMatchObject({ status: 'PENDING' });

    const changed = engine(initialGlobalState(), evaluation({ WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 }, '2026-01-13'));
    changed.createMonthlyPlan('2026-01');
    const old = operation(changed.exportBackup(), 'V3', 'WORLD');
    const replacementEngine = new GlobalPortfolioEngine(changed.exportBackup(), { now, evaluation: evaluation({ WORLD: 0, SP500: 0, NASDAQ: 10000, CASH: 0 }) });
    replacementEngine.createMonthlyPlan('2026-01');
    const replaced = replacementEngine.exportBackup();
    expect(replaced.operations.find(item => item.id === old.id)).toMatchObject({ status: 'SUPERSEDED', supersededBy: null });
    expect(replaced.operations.filter(item => item.status !== 'SUPERSEDED' && item.asset === 'NASDAQ')).toHaveLength(1);
    expect(replaced.operations.find(item => item.asset === 'WORLD' && item.status !== 'SUPERSEDED')).toBeUndefined();
  });

  it('accumulates stock reserve once per month and converts only the current reserve when a stock is selected', () => {
    const service = engine();
    service.createMonthlyPlan('2026-01');
    expect(service.exportBackup().stockReserveCents).toBe(13000);
    expect(service.exportBackup().operations.some(item => item.block === 'STOCK')).toBe(false);
    service.saveInstrument(stockInput);
    service.createMonthlyPlan('2026-01');
    expect(service.exportBackup().stockReserveCents).toBe(0);
    expect(operation(service.exportBackup(), 'STOCK', 'STOCK:AAPL').targetCents).toBe(13000);
    service.createMonthlyPlan('2026-02');
    expect(service.exportBackup().stockReserveCents).toBe(0);
    expect(service.exportBackup().plans).toHaveLength(2);
  });

  it('marks stock reserve as handled externally without creating or changing financial operations', () => {
    const service = engine();
    service.createMonthlyPlan('2026-01');
    const operations = service.exportBackup().operations;
    service.setStockHandled('2026-01', true);
    expect(service.getDashboard().stockHandledMonths).toEqual(['2026-01']);
    expect(service.exportBackup().operations).toEqual(operations);
    expect(service.exportBackup().stockReserveCents).toBe(13000);
    expect(service.getDashboard().performance.reservedStockCents).toBe(13000);
    service.setStockHandled('2026-01', false);
    expect(service.getDashboard().stockHandledMonths).toEqual([]);
    expect(service.exportBackup().operations).toEqual(operations);
    expect(() => service.setStockHandled('2026-13', true)).toThrow();
  });

  it('binds a newly configured monetary fund to the pending defensive step', () => {
    const service = engine(initialGlobalState(), evaluation({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 }));
    service.createMonthlyPlan('2026-01');
    const before = operation(service.exportBackup(), 'V3', 'CASH');
    expect(before.instrumentId).toBeNull();
    service.saveInstrument({ id: 'cash-test', asset: 'CASH', name: 'Synthetic money market', isin: 'LU0261952922', entity: 'Test broker', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null });
    service.refreshPlan('global-2026-01');
    const after = operation(service.exportBackup(), 'V3', 'CASH');
    expect(after.instrumentId).toBe('cash-test');
    expect(after.targetCents).toBe(60000);
    expect(after.status).toBe('PENDING');
    expect(service.exportBackup().operations.find(item => item.id === before.id)?.status).toBe('SUPERSEDED');
    expect(service.exportBackup().operations.filter(item => item.asset === 'CASH' && item.status !== 'SUPERSEDED')).toHaveLength(1);
  });

  it('does not subscribe configured cash when the V3 target is unavailable', () => {
    const state = initialGlobalState();
    const withCash = { ...state, instruments: [...state.instruments, { id: 'cash-test', asset: 'CASH' as const, name: 'Synthetic money market', isin: 'LU0261952922', entity: 'Test broker', currency: 'EUR' as const, kind: 'FUND' as const, taxDeferred: true, costBps: null }] };
    const service = engine(withCash, evaluation(null));
    service.createMonthlyPlan('2026-01');
    expect(service.exportBackup().operations.filter(item => item.block === 'V3')).toEqual([]);
  });

  it('keeps new geographic blocks as explicit steps until their instruments are configured', () => {
    const service = engine();
    service.createMonthlyPlan('2026-01');
    let state = service.exportBackup();
    expect(operation(state, 'EUROPE', 'EUROPE')).toMatchObject({ targetCents: 5000, instrumentId: null, status: 'PENDING' });
    expect(operation(state, 'EMERGING_MARKETS', 'EMERGING_MARKETS')).toMatchObject({ targetCents: 5000, instrumentId: null, status: 'PENDING' });
    service.saveInstrument({ id: 'europe-fund-test', asset: 'EUROPE', name: 'Synthetic MSCI Europe fund', isin: 'IE00B4K48X80', entity: 'Test broker', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null });
    service.saveInstrument({ id: 'em-fund-test', asset: 'EMERGING_MARKETS', name: 'Synthetic emerging markets fund', isin: 'IE00BKM4GZ66', entity: 'Test broker', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null });
    service.createMonthlyPlan('2026-01');
    state = service.exportBackup();
    expect(operation(state, 'EUROPE', 'EUROPE')).toMatchObject({ targetCents: 5000, instrumentId: 'europe-fund-test' });
    expect(operation(state, 'EMERGING_MARKETS', 'EMERGING_MARKETS')).toMatchObject({ targetCents: 5000, instrumentId: 'em-fund-test' });
  });

  it('keeps healthcare, gold, bitcoin, Europe, emerging, SP500 and CASH pending without executable instruments', () => {
    const state = initialGlobalState();
    const without = { ...state, instruments: state.instruments.filter(item => item.asset === 'WORLD' || item.asset === 'NASDAQ') };
    const service = engine(without, evaluation({ WORLD: 5000, SP500: 3000, NASDAQ: 1000, CASH: 1000 }));
    service.createMonthlyPlan('2026-01');
    const result = service.exportBackup();
    for (const [block, asset] of [['HEALTHCARE', 'HEALTHCARE'], ['GOLD', 'GOLD'], ['EUROPE', 'EUROPE'], ['EMERGING_MARKETS', 'EMERGING_MARKETS'], ['BITCOIN', 'BITCOIN'], ['V3', 'SP500'], ['V3', 'CASH']] as const) {
      expect(operation(result, block, asset)).toMatchObject({ status: 'PENDING', instrumentId: null, remainingCents: expect.any(Number) });
    }
    expect(new InstrumentRegistry().forAsset('SP500')).toBeNull();
    expect(new InstrumentRegistry().forAsset('CASH')).toBeNull();
    expect(new InstrumentRegistry().forAsset('EUROPE')).toBeNull();
    expect(new InstrumentRegistry().forAsset('EMERGING_MARKETS')).toBeNull();
    const healthcare = operation(result, 'HEALTHCARE', 'HEALTHCARE');
    expect(() => service.submitOperation(healthcare.id, { amountCents: 10000, effectiveAt: '2026-01-16' })).toThrow('confirmed ISIN');
    expect(() => service.confirmOperation(healthcare.id, { amountCents: 10000, effectiveAt: '2026-01-16' })).toThrow('confirmed ISIN');
  });

  it('contains defensive cash entirely inside V3 and leaves other block targets intact', () => {
    const service = engine(initialGlobalState(), evaluation({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 }));
    const plan = service.createMonthlyPlan('2026-01');
    const state = service.exportBackup();
    expect(operation(state, 'V3', 'CASH')).toMatchObject({ targetCents: 60000, block: 'V3' });
    expect(state.operations.filter(item => item.asset === 'CASH')).toHaveLength(1);
    expect(plan.blockTargets).toMatchObject({ STOCK: 13000, HEALTHCARE: 5000, GOLD: 10000, EUROPE: 5000, EMERGING_MARKETS: 5000, BITCOIN: 2000 });
  });

  it('caps recalculated monthly orders after a committed purchase', () => {
    const service = engine(legacyState(), evaluation());
    service.saveInstrument(stockInput);
    service.createMonthlyPlan('2026-01');
    const stock = operation(service.exportBackup(), 'STOCK', 'STOCK:AAPL');
    expect(stock.targetCents).toBe(18000);
    service.confirmOperation(stock.id, { amountCents: stock.targetCents, effectiveAt: '2026-01-16' });

    service.updateAllocationVersion('V2');
    const plan = service.createMonthlyPlan('2026-01');
    const state = service.exportBackup();
    const active = state.operations.filter(item => item.planId === plan.id && !['SUPERSEDED', 'CANCELLED', 'FAILED'].includes(item.status));
    const allocated = active.reduce((sum, item) => sum + item.targetCents, plan.reservedStockCents);

    expect(state.operations.find(item => item.id === stock.id)).toMatchObject({ status: 'SETTLED', targetCents: 18000, executedCents: 18000 });
    expect(plan).toMatchObject({ allocationVersion: 'V2', totalCents: 100000 });
    expect(allocated).toBeLessThanOrEqual(plan.totalCents);
    expect(allocated).toBe(plan.totalCents);
  });

  it('keeps stale or unavailable V3 data non-executable instead of inventing an allocation', () => {
    const service = engine(initialGlobalState(), { ...evaluation(null), dataStatus: 'STALE' });
    service.createMonthlyPlan('2026-01');
    const result = service.exportBackup();
    expect(result.operations.filter(item => item.block === 'V3')).toEqual([]);
    expect(result.operations.filter(item => item.asset === 'CASH')).toEqual([]);
    expect(result.plans[0]!.blockTargets.V3).toBe(60000);
  });

  it('supersedes only stale pending V3 steps and regenerates exact target amounts once data recovers', () => {
    const service = engine(initialGlobalState(), evaluation({ WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }));
    service.createMonthlyPlan('2026-01');
    const initial = service.exportBackup();
    expect(operation(initial, 'V3', 'WORLD').targetCents).toBe(51000);
    expect(operation(initial, 'V3', 'NASDAQ').targetCents).toBe(9000);

    const stale = new GlobalPortfolioEngine(initial, { now, evaluation: { ...evaluation({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 }), dataStatus: 'STALE' } });
    stale.createMonthlyPlan('2026-01');
    const blocked = stale.exportBackup();
    expect(blocked.operations.filter(item => item.block === 'V3' && item.status !== 'SUPERSEDED')).toEqual([]);
    expect(blocked.operations.filter(item => item.asset === 'CASH' && item.status !== 'SUPERSEDED')).toEqual([]);

    const recovered = new GlobalPortfolioEngine(blocked, { now, evaluation: evaluation({ WORLD: 3750, SP500: 0, NASDAQ: 3750, CASH: 2500 }) });
    recovered.createMonthlyPlan('2026-01');
    const regenerated = recovered.exportBackup();
    expect(operation(regenerated, 'V3', 'WORLD').targetCents).toBe(22500);
    expect(operation(regenerated, 'V3', 'NASDAQ').targetCents).toBe(22500);
    expect(operation(regenerated, 'V3', 'CASH').targetCents).toBe(15000);
    expect(regenerated.operations.filter(item => item.block === 'V3' && item.status !== 'SUPERSEDED')).toHaveLength(3);
    recovered.createMonthlyPlan('2026-01');
    expect(recovered.exportBackup()).toEqual(regenerated);
  });

  it('regenerates the current target after cancelling an invalid submitted cash fallback', () => {
    const service = engine(initialGlobalState(), evaluation({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 }));
    service.saveInstrument({ id: 'cash-test', asset: 'CASH', name: 'Cash fixture', isin: 'LU0261952922', entity: 'Test', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null });
    service.createMonthlyPlan('2026-01');
    const cash = operation(service.exportBackup(), 'V3', 'CASH');
    service.submitOperation(cash.id, { amountCents: 60000, effectiveAt: '2026-01-16' });
    service.cancelOperation(cash.id, 'Descartar fallback monetario erróneo');
    const recovered = new GlobalPortfolioEngine(service.exportBackup(), { now, evaluation: evaluation({ WORLD: 3750, SP500: 0, NASDAQ: 3750, CASH: 2500 }) });
    recovered.createMonthlyPlan('2026-01');
    const state = recovered.exportBackup();
    expect(state.operations.find(item => item.id === cash.id)).toMatchObject({ status: 'CANCELLED', failureReason: 'Descartar fallback monetario erróneo' });
    expect(operation(state, 'V3', 'WORLD').targetCents).toBe(22500);
    expect(operation(state, 'V3', 'NASDAQ').targetCents).toBe(22500);
    expect(operation(state, 'V3', 'CASH').targetCents).toBe(15000);
    expect(state.operations.filter(item => item.block === 'V3' && !['CANCELLED', 'SUPERSEDED'].includes(item.status))).toHaveLength(3);
  });

  it('relinks legacy submitted operations without instruments or executions', () => {
    const target = { WORLD: 3750, SP500: 0, NASDAQ: 3750, CASH: 2500 } as const;
    const service = engine(legacyState(), evaluation(target));
    service.createMonthlyPlan('2026-01');
    const invalid = service.exportBackup();
    const legacy = {
      ...invalid,
      operations: invalid.operations.map(operation => operation.block === 'V3' ? { ...operation, status: 'SUBMITTED' as const } : operation),
    };
    const recovered = new GlobalPortfolioEngine(legacy, { now, evaluation: evaluation(target) });
    recovered.saveInstrument({ id: 'cash-test', asset: 'CASH', name: 'Groupama Trésorerie', isin: 'FR0000989626', entity: 'MyInvestor', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: 15 });
    recovered.saveInstrument({ id: 'health-test', asset: 'HEALTHCARE', name: 'JPM Global Healthcare A', isin: 'LU0880062913', entity: 'MyInvestor', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: 170 });
    expect(recovered.linkPlanInstruments('global-2026-01')).toBe(2);
    const state = recovered.exportBackup();
    expect(operation(state, 'V3', 'WORLD')).toMatchObject({ instrumentId: 'world-myinvestor', targetCents: 22500, status: 'SUBMITTED' });
    expect(operation(state, 'V3', 'NASDAQ')).toMatchObject({ instrumentId: 'nasdaq-myinvestor', targetCents: 22500, status: 'SUBMITTED' });
    expect(operation(state, 'V3', 'CASH')).toMatchObject({ instrumentId: 'cash-test', targetCents: 15000, status: 'SUBMITTED' });
    expect(state.operations.filter(item => item.block === 'V3' && item.status === 'CANCELLED')).toHaveLength(0);
    expect(state.operations.filter(item => item.block === 'V3' && !['CANCELLED', 'SUPERSEDED'].includes(item.status))).toHaveLength(3);
  });

  it('preserves submitted V3 operations while stale and does not create replacement transfers', () => {
    const service = engine(initialGlobalState(), evaluation({ WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }));
    service.createMonthlyPlan('2026-01');
    const world = operation(service.exportBackup(), 'V3', 'WORLD');
    service.submitOperation(world.id, { amountCents: 51000, effectiveAt: '2026-01-16' });
    const submitted = service.exportBackup().operations.find(item => item.id === world.id)!;
    const stale = new GlobalPortfolioEngine(service.exportBackup(), { now, evaluation: { ...evaluation(null), dataStatus: 'STALE' } });
    stale.createMonthlyPlan('2026-01');
    expect(stale.exportBackup().operations.find(item => item.id === world.id)).toEqual(submitted);
    expect(stale.exportBackup().operations.filter(item => item.type === 'TRANSFER')).toEqual([]);
  });
});
