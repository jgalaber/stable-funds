import { describe, expect, it } from 'vitest';
import type { NavPoint } from '@stable-funds/contracts';
import {
  GLOBAL_WEIGHTS_V1_BPS, GlobalPortfolioEngine, InstrumentRegistry, PerformanceAnalyticsService, ProjectionService,
  RebalancingService, initialGlobalState, type GlobalBlock, type PerformanceBase,
} from './index.js';

const now = () => new Date('2026-12-15T12:00:00Z');
const stock = { id: 'apple-test', asset: 'STOCK:AAPL' as const, name: 'Synthetic stock fixture', isin: 'US0378331005', entity: 'Test broker', currency: 'USD' as const, kind: 'STOCK' as const, taxDeferred: false, costBps: null };
const values: Record<GlobalBlock, number> = { V3: 58000, STOCK: 18000, HEALTHCARE: 10000, GOLD: 12000, EUROPE: 0, EMERGING_MARKETS: 0, BITCOIN: 2000 };
function legacyState() {
  const state = initialGlobalState();
  return { ...state, config: { ...state.config, allocationVersion: 'V1' as const, weightsBps: GLOBAL_WEIGHTS_V1_BPS } };
}
function valuedEngine(): GlobalPortfolioEngine {
  const engine = new GlobalPortfolioEngine(legacyState(), { now });
  engine.saveInstrument(stock);
  for (const block of ['V3', 'STOCK', 'HEALTHCARE', 'GOLD', 'BITCOIN'] as const) engine.recordValuation({ block, amountCents: values[block], effectiveAt: '2026-12-14' });
  return engine;
}
function point(session: string, nav: number): NavPoint {
  return { session, nav, equityCents: Math.round(100000 * nav), externalFlowCents: 0, positions: { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 0 }, transitCents: 0 };
}

describe('InstrumentRegistry', () => {
  it('loads validated defaults and validates manual stock input', () => {
    const registry = new InstrumentRegistry();
    expect(registry.list()).toHaveLength(4);
    expect(registry.forAsset('HEALTHCARE')).toBeNull();
    expect(registry.forAsset('SP500')).toBeNull();
    expect(registry.forAsset('CASH')).toBeNull();
    const saved = registry.save(stock);
    expect(saved.instrument.id).toBe('apple-test');
    expect(new InstrumentRegistry(saved.instruments).selectedStock()?.asset).toBe('STOCK:AAPL');
    expect(() => registry.save({ ...stock, isin: 'US0378331004' })).toThrow('checksum');
    expect(() => registry.save({ ...stock, name: ' ' })).toThrow('name');
    expect(() => registry.save({ ...stock, costBps: -1 })).toThrow('costBps');
    expect(() => registry.save({ ...stock, asset: 'WORLD', kind: 'STOCK' })).toThrow('together');
  });
});

describe('RebalancingService and PortfolioValuationService', () => {
  it('alerts only with complete V3 valuations and proposes exact transfers without changing state', () => {
    const engine = new GlobalPortfolioEngine(initialGlobalState(), {
      now,
      evaluation: { asOf: '2026-12-15', target: { WORLD: 3750, SP500: 0, NASDAQ: 3750, CASH: 2500 }, signal: null, executionNotBefore: '2026-12-16', nextContributionSession: '2026-12-16', dataStatus: 'CURRENT', signalDetail: null },
    });
    engine.saveInstrument({ id: 'sp500-test', asset: 'SP500', name: 'S&P 500 fixture', isin: 'IE00B5BMR087', entity: 'Test', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null });
    engine.saveInstrument({ id: 'cash-test', asset: 'CASH', name: 'Cash fixture', isin: 'LU0261952922', entity: 'Test', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null });
    for (const [instrumentId, valueCents] of [['world-myinvestor', 70000], ['nasdaq-myinvestor', 10000], ['sp500-test', 0], ['cash-test', 20000]] as const) {
      engine.recordHolding({ instrumentId, kind: 'OPENING', investedCents: valueCents, valueCents, effectiveAt: '2026-12-14' });
    }
    const before = engine.exportBackup();
    const review = engine.getDashboard().v3Rebalance;
    expect(review).toMatchObject({ available: true, needed: true, equityCents: 100000, valuationAsOf: '2026-12-14' });
    expect(review.transfers).toEqual([{ from: 'WORLD', to: 'NASDAQ', amountCents: 27500 }, { from: 'WORLD', to: 'CASH', amountCents: 5000 }]);
    expect(review.deviations).toEqual({ WORLD: 32500, SP500: 0, NASDAQ: -27500, CASH: -5000 });
    expect(engine.exportBackup()).toEqual(before);
    for (const [instrumentId, valueCents] of [['world-myinvestor', 37500], ['nasdaq-myinvestor', 37500], ['sp500-test', 0], ['cash-test', 25000]] as const) {
      engine.recordHolding({ instrumentId, kind: 'VALUATION', investedCents: 0, valueCents, effectiveAt: '2026-12-15' });
    }
    expect(engine.getDashboard().v3Rebalance).toMatchObject({ available: true, needed: false, transfers: [] });
  });

  it('blocks V3 review with unknown balances, stale data or pending transfers instead of assuming zero', () => {
    const service = new RebalancingService(now);
    const current = { asOf: '2026-12-15', target: { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }, signal: null, executionNotBefore: '2026-12-16', nextContributionSession: '2026-12-16', dataStatus: 'CURRENT', signalDetail: null } as const;
    expect(service.reviewV3(initialGlobalState(), current)).toMatchObject({ available: false, needed: false, transfers: [] });
    expect(service.reviewV3(initialGlobalState(), { ...current, dataStatus: 'STALE' })).toMatchObject({ available: false, needed: false });
    const engine = new GlobalPortfolioEngine(initialGlobalState(), { evaluation: current });
    engine.createMonthlyPlan('2026-12');
    const operation = engine.exportBackup().operations.find(item => item.asset === 'WORLD')!;
    const pending = { ...engine.exportBackup(), operations: [{ ...operation, type: 'TRANSFER' as const }] };
    expect(service.reviewV3(pending, current)).toMatchObject({ available: false, reason: expect.stringContaining('pendientes') });
  });


  it('keeps unreported active balances unknown except unassigned stock picking', () => {
    const state = initialGlobalState();
    const valuations = new RebalancingService(now).valuations(state);
    expect(valuations.find(item => item.block === 'STOCK')).toMatchObject({ valueCents: 0, targetBps: 1300, actualBps: null, targetCents: null, deviationCents: null });
    expect(valuations.filter(item => item.block !== 'STOCK').every(item => item.valueCents === null && item.actualBps === null && item.targetCents === null && item.deviationCents === null)).toBe(true);
    const engine = new GlobalPortfolioEngine(state, { now });
    expect(engine.annualReview(2026)).toMatchObject({ available: false, operations: [], contributionAlternativeCents: null });
    expect(engine.annualReview(2026).reason).toContain('EUROPE');
    expect(engine.getDashboard().performance).toMatchObject({ currentValueCents: null, profitCents: null, returnRatio: null, metrics: null });
  });

  it('counts unassigned stock as zero, but not a selected or explicitly valued stock position', () => {
    const otherBlocks = [['V3', 60000], ['HEALTHCARE', 5000], ['GOLD', 10000], ['EUROPE', 5000], ['EMERGING_MARKETS', 5000], ['BITCOIN', 2000]] as const;
    const unassigned = new GlobalPortfolioEngine(initialGlobalState(), { now });
    for (const [block, amountCents] of otherBlocks) unassigned.recordValuation({ block, amountCents, effectiveAt: '2026-12-14' });
    const unassignedDashboard = unassigned.getDashboard();
    expect(unassignedDashboard.valuations.find(item => item.block === 'STOCK')).toMatchObject({ valueCents: 0, actualBps: 0 });
    expect(unassignedDashboard.performance.currentValueCents).toBe(87000);

    const selected = new GlobalPortfolioEngine(initialGlobalState(), { now });
    selected.saveInstrument(stock);
    for (const [block, amountCents] of otherBlocks) selected.recordValuation({ block, amountCents, effectiveAt: '2026-12-14' });
    expect(selected.getDashboard().valuations.find(item => item.block === 'STOCK')).toMatchObject({ valueCents: null, actualBps: null });
    expect(selected.getDashboard().performance.currentValueCents).toBeNull();

    const explicitlyValued = new GlobalPortfolioEngine(initialGlobalState(), { now });
    explicitlyValued.recordValuation({ block: 'STOCK', amountCents: 5000, effectiveAt: '2026-12-14' });
    expect(explicitlyValued.getDashboard().valuations.find(item => item.block === 'STOCK')).toMatchObject({ valueCents: 5000, asOf: '2026-12-14' });
  });

  it('computes actual weights, deviations and a contributions-before-sales alternative', () => {
    const engine = valuedEngine();
    const review = engine.annualReview(2026);
    expect(review.available).toBe(true);
    expect(review.valuations.find(item => item.block === 'GOLD')).toMatchObject({ actualBps: 1200, targetBps: 1000, targetCents: 10000, deviationCents: 2000 });
    expect(review.contributionAlternativeCents).toEqual({ V3: 14000, STOCK: 3600, HEALTHCARE: 2000, GOLD: 0, EUROPE: 0, EMERGING_MARKETS: 0, BITCOIN: 400 });
    expect(review.operations).toHaveLength(2);
    expect(review.operations.find(item => item.block === 'GOLD')).toMatchObject({ type: 'SALE', amountCents: 2000, taxWarning: true });
    expect(review.operations.find(item => item.block === 'V3')).toMatchObject({ type: 'SUBSCRIPTION', amountCents: 2000, taxWarning: false });
  });

  it('only creates manual pending operations and confirms an annual review idempotently', () => {
    const engine = valuedEngine();
    const confirmed = engine.confirmAnnualReview(2026);
    expect(confirmed).toHaveLength(2);
    expect(confirmed.find(item => item.block === 'GOLD')).toMatchObject({ status: 'PENDING', type: 'SALE', executedCents: 0, remainingCents: 2000 });
    const once = engine.exportBackup();
    expect(engine.confirmAnnualReview(2026)).toEqual(confirmed);
    expect(engine.exportBackup()).toEqual(once);
  });

  it('does not invent stock or missing sale instruments for annual operations', () => {
    const engine = new GlobalPortfolioEngine(legacyState(), { now });
    for (const block of ['V3', 'STOCK', 'HEALTHCARE', 'GOLD', 'BITCOIN'] as const) {
      const amountCents = block === 'STOCK' ? 20000 : block === 'V3' ? 56000 : values[block];
      engine.recordValuation({ block, amountCents, effectiveAt: '2026-12-14' });
    }
    expect(engine.annualReview(2026)).toMatchObject({ available: false, reason: expect.stringContaining('STOCK') });
    expect(() => engine.confirmAnnualReview(2026)).toThrow();
  });

  it('consolidates complete valuations and records valuation inputs idempotently', () => {
    const engine = valuedEngine();
    expect(engine.getDashboard().performance).toMatchObject({ contributedCents: 0, currentValueCents: 100000, profitCents: 100000, returnRatio: null });
    const before = engine.exportBackup();
    engine.recordValuation({ block: 'GOLD', amountCents: 12000, effectiveAt: '2026-12-14' });
    expect(engine.exportBackup()).toEqual(before);
  });

  it('counts a monthly plan as contributed only from its own month', () => {
    const target = { WORLD: 3750, SP500: 0, NASDAQ: 3750, CASH: 2500 };
    const evaluation = { asOf: '2026-12-15', target, signal: null, executionNotBefore: '2026-12-16', nextContributionSession: '2026-12-16', dataStatus: 'CURRENT', signalDetail: null } as const;
    const before = new GlobalPortfolioEngine(initialGlobalState(), { now: () => new Date('2026-12-20T12:00:00Z'), evaluation });
    before.createMonthlyPlan('2027-01');
    expect(before.getDashboard().performance).toMatchObject({ contributedCents: 0, pendingCents: 0, reservedStockCents: 0 });
    const world = before.exportBackup().operations.find(operation => operation.asset === 'WORLD')!;
    before.confirmOperation(world.id, { amountCents: 22500, effectiveAt: '2026-12-16' });
    expect(before.getDashboard().performance).toMatchObject({ contributedCents: 22500, pendingCents: 0, reservedStockCents: 0 });
    const arrived = new GlobalPortfolioEngine(before.exportBackup(), { now: () => new Date('2027-01-20T12:00:00Z') });
    expect(arrived.getDashboard().performance).toMatchObject({ contributedCents: 100000, pendingCents: 64500, reservedStockCents: 13000 });
  });
});

describe('PerformanceAnalyticsService', () => {
  it('uses domain metrics and computes alpha and monetary Sharpe only on aligned histories', () => {
    const sessions = ['2024-01-01', '2024-07-01', '2025-01-02'];
    const history = [point(sessions[0]!, 1), point(sessions[1]!, 1.02), point(sessions[2]!, 1.1)];
    const sp500 = [point(sessions[0]!, 1), point(sessions[1]!, 1.01), point(sessions[2]!, 1.05)];
    const cash = [point(sessions[0]!, 1), point(sessions[1]!, 1.01), point(sessions[2]!, 1.02)];
    const base: PerformanceBase = { contributedCents: 100000, currentValueCents: 110000, profitCents: 10000, returnRatio: 0.1, pendingCents: 0, reservedStockCents: 0 };
    const result = new PerformanceAnalyticsService().analyze(base, { history, sp500, cash, benchmarks: [{ strategy: 'SP500_BH', nav: sp500 }] });
    expect(result.metrics?.twr).toBeCloseTo(0.1);
    expect(result.metrics?.xirr).not.toBeNull();
    expect(result.alphaSp500).not.toBeNull();
    expect(result.sharpeVsCash).not.toBeNull();
    expect(result.benchmarks[0]?.metrics?.twr).toBeCloseTo(0.05);
    const unaligned = new PerformanceAnalyticsService().analyze(base, { history, sp500: sp500.slice(1), cash: [] });
    expect(unaligned.alphaSp500).toBeNull();
    expect(unaligned.sharpeVsCash).toBeNull();
    expect(unaligned.warnings.length).toBeGreaterThan(0);
    expect(new PerformanceAnalyticsService().analyze(base).metrics).toBeNull();
  });
});

describe('ProjectionService', () => {
  it('keeps all scenarios null until the user supplies rates', () => {
    const result = new ProjectionService().project(10000, 0, { pessimistic: null, median: null, optimistic: null });
    expect(result.map(point => point.year)).toEqual([1, 3, 5, 7, 10, 15, 20]);
    expect(result[0]).toEqual({ year: 1, contributedCents: 120000, pessimisticCents: null, medianCents: null, optimisticCents: null });
  });

  it('does not turn an unknown current portfolio value into a fictitious zero', () => {
    const result = new ProjectionService().project(10000, null, { pessimistic: 0, median: 0, optimistic: 0 });
    expect(result[0]).toEqual({ year: 1, contributedCents: 120000, pessimisticCents: null, medianCents: null, optimisticCents: null });
  });

  it('uses configurable contributions and explicit annual rates without inventing defaults', () => {
    const result = new ProjectionService().project(10000, 100000, { pessimistic: 0, median: 0, optimistic: 0 });
    expect(result[0]).toMatchObject({ contributedCents: 220000, pessimisticCents: 220000, medianCents: 220000, optimisticCents: 220000 });
    const engine = new GlobalPortfolioEngine(initialGlobalState(), { now });
    engine.getProjection({ pessimistic: -0.01, median: 0, optimistic: 0.01 });
    expect(engine.exportBackup().projection).toEqual({ pessimistic: -0.01, median: 0, optimistic: 0.01 });
  });
});
