import { describe, expect, it } from 'vitest';
import { GLOBAL_WEIGHTS_V1_BPS, GlobalPortfolioEngine, initialGlobalState, type HoldingInput } from './index.js';

const now = () => new Date('2026-12-15T12:00:00Z');
const opening: HoldingInput = { instrumentId: 'world-myinvestor', kind: 'OPENING', investedCents: 100000, valueCents: 120000, effectiveAt: '2026-12-10' };
const evaluation = { asOf: '2026-12-10', target: { WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 }, signal: null, executionNotBefore: '2026-12-11', nextContributionSession: '2026-12-11', dataStatus: 'CURRENT', signalDetail: null } as const;
function engine(): GlobalPortfolioEngine {
  const state = initialGlobalState();
  const portfolio = new GlobalPortfolioEngine({ ...state, config: { ...state.config, allocationVersion: 'V1', weightsBps: GLOBAL_WEIGHTS_V1_BPS } }, { now, evaluation });
  for (const block of ['STOCK', 'HEALTHCARE', 'GOLD', 'BITCOIN'] as const) portfolio.recordValuation({ block, amountCents: 0, effectiveAt: '2026-12-09' });
  return portfolio;
}
describe('declared holdings', () => {
  it('does not infer unreported block balances from a single declared fund', () => {
    const portfolio = new GlobalPortfolioEngine(initialGlobalState(), { now });
    portfolio.recordHolding(opening);
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 100000, currentValueCents: null, profitCents: null });
    expect(portfolio.getDashboard().valuations.find(value => value.block === 'V3')).toMatchObject({ valueCents: 120000, actualBps: null });
    expect(portfolio.getDashboard().valuations.find(value => value.block === 'STOCK')).toMatchObject({ valueCents: 0, actualBps: null });
    expect(portfolio.getDashboard().valuations.filter(value => value.block !== 'V3' && value.block !== 'STOCK').every(value => value.valueCents === null)).toBe(true);
  });

  it('rejects aggregate cents overflow without persisting the new record', () => {
    const portfolio = new GlobalPortfolioEngine(initialGlobalState(), { now });
    portfolio.recordHolding({ ...opening, investedCents: Number.MAX_SAFE_INTEGER, valueCents: 0 });
    const before = portfolio.state;
    expect(() => portfolio.recordHolding({ ...opening, kind: 'CONTRIBUTION', investedCents: 1, valueCents: 0, effectiveAt: '2026-12-11' })).toThrow();
    expect(portfolio.state).toEqual(before);
  });

  it('records initial cost and explicit current values, totals and block weights without a monthly plan', () => {
    const portfolio = engine();
    portfolio.recordHolding(opening);
    portfolio.recordHolding({ ...opening, instrumentId: 'gold-etc', investedCents: 30000, valueCents: 40000 });
    const dashboard = portfolio.getDashboard();
    expect(dashboard.plan).toBeNull();
    expect(dashboard.holdings.find(holding => holding.instrumentId === opening.instrumentId)).toEqual({ instrumentId: opening.instrumentId, investedCents: 100000, valueCents: 120000, effectiveAt: '2026-12-10' });
    expect(dashboard.holdings.find(holding => holding.instrumentId === 'nasdaq-myinvestor')).toMatchObject({ investedCents: 0, valueCents: null, effectiveAt: null });
    expect(dashboard.performance).toMatchObject({ contributedCents: 130000, currentValueCents: 160000, profitCents: 30000 });
    expect(dashboard.valuations.find(value => value.block === 'V3')).toMatchObject({ valueCents: 120000, actualBps: 7500 });
    expect(dashboard.valuations.find(value => value.block === 'GOLD')).toMatchObject({ valueCents: 40000, actualBps: 2500 });
    expect(portfolio.getProjection({ pessimistic: 0, median: 0, optimistic: 0 })[0]).toMatchObject({ contributedCents: 1330000, medianCents: 1360000 });
  });

  it('allows the first actual contribution without opening and never resets cost on valuation', () => {
    const portfolio = engine();
    const contribution: HoldingInput = { ...opening, kind: 'CONTRIBUTION', investedCents: 10000, valueCents: 9900 };
    portfolio.recordHolding(contribution);
    portfolio.recordHolding({ ...opening, kind: 'VALUATION', investedCents: 999999, valueCents: 11000, effectiveAt: '2026-12-12' });
    portfolio.recordHolding({ ...contribution, investedCents: 2000, valueCents: 1900, effectiveAt: '2026-12-13' });
    expect(portfolio.getDashboard().holdings[0]).toMatchObject({ investedCents: 12000, valueCents: 12900 });
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 12000, currentValueCents: 12900, profitCents: 900 });
    expect(portfolio.state.holdingRecords?.find(record => record.kind === 'VALUATION')?.investedCents).toBe(0);
  });

  it('deduplicates retries, permits later contributions and permits only one opening', () => {
    const portfolio = engine();
    const record = portfolio.recordHolding(opening);
    expect(portfolio.recordHolding({ ...opening })).toEqual(record);
    expect(() => portfolio.recordHolding({ ...opening, valueCents: 120001 })).toThrow('Opening already');
    const contribution: HoldingInput = { ...opening, kind: 'CONTRIBUTION', investedCents: 5000, valueCents: 4990, effectiveAt: '2026-12-11' };
    portfolio.recordHolding(contribution); portfolio.recordHolding({ ...contribution });
    portfolio.recordHolding({ ...contribution, effectiveAt: '2026-12-12' });
    expect(portfolio.state.holdingRecords).toHaveLength(3);
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 110000, currentValueCents: 129980 });
    const before = portfolio.state;
    for (const invalid of [
      { ...opening, instrumentId: 'missing' }, { ...opening, investedCents: -1 },
      { ...opening, valueCents: 1.1 }, { ...opening, investedCents: Number.MAX_SAFE_INTEGER + 1 },
      { ...opening, effectiveAt: '2026-02-30' }, { ...opening, effectiveAt: '2026-12-16' },
      { ...contribution, effectiveAt: '2026-12-09' }, { ...contribution, investedCents: 0 },
    ]) expect(() => portfolio.recordHolding(invalid)).toThrow();
    expect(portfolio.state).toEqual(before);
  });

  it('derives existing monthly executions without a manual opening and retains set-aside semantics', () => {
    const portfolio = engine();
    portfolio.createMonthlyPlan('2026-12');
    const world = portfolio.state.operations.find(operation => operation.asset === 'WORLD')!;
    portfolio.confirmOperation(world.id, { amountCents: 10000, effectiveAt: '2026-12-11' });
    expect(portfolio.getDashboard().holdings[0]).toMatchObject({ investedCents: 10000, valueCents: 10000 });
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 100000, currentValueCents: 100000, profitCents: 0, pendingCents: 72000, reservedStockCents: 18000 });
    portfolio.recordHolding({ ...opening, effectiveAt: '2026-12-12', investedCents: 50000, valueCents: 60000 });
    expect(portfolio.getDashboard().holdings[0]).toMatchObject({ investedCents: 50000, valueCents: 60000 });
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 140000, currentValueCents: 150000, profitCents: 10000 });
    portfolio.confirmOperation(world.id, { amountCents: 5000, effectiveAt: '2026-12-13' });
    expect(portfolio.getDashboard().holdings[0]).toMatchObject({ investedCents: 55000, valueCents: 65000 });
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 140000, currentValueCents: 150000, profitCents: 10000 });
    portfolio.recordHolding({ ...opening, kind: 'VALUATION', investedCents: 0, valueCents: 70000, effectiveAt: '2026-12-14' });
    expect(portfolio.getDashboard().holdings[0]).toMatchObject({ investedCents: 55000, valueCents: 70000 });
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 140000, currentValueCents: 155000 });
  });

  it('handles same-day execution before and after a holding snapshot exactly once', () => {
    const portfolio = engine();
    portfolio.createMonthlyPlan('2026-12');
    const world = portfolio.state.operations.find(operation => operation.asset === 'WORLD')!;
    portfolio.confirmOperation(world.id, { amountCents: 10000, effectiveAt: '2026-12-11' });
    portfolio.recordHolding({ ...opening, effectiveAt: '2026-12-11' });
    portfolio.confirmOperation(world.id, { amountCents: 5000, effectiveAt: '2026-12-11' });
    expect(portfolio.getDashboard().holdings[0]).toMatchObject({ investedCents: 105000, valueCents: 125000 });
    portfolio.recordHolding({ ...opening, kind: 'VALUATION', effectiveAt: '2026-12-11', valueCents: 130000 });
    expect(portfolio.getDashboard().holdings[0]).toMatchObject({ investedCents: 105000, valueCents: 130000 });
    expect(portfolio.getDashboard().performance.contributedCents).toBe(190000);
  });

  it('uses block manual valuations as snapshots, not additional investments or duplicated execution values', () => {
    const portfolio = engine();
    portfolio.recordHolding(opening);
    portfolio.recordValuation({ block: 'V3', amountCents: 125000, effectiveAt: '2026-12-11' });
    expect(portfolio.getDashboard().performance).toMatchObject({ contributedCents: 100000, currentValueCents: 125000 });
    portfolio.createMonthlyPlan('2026-12');
    const world = portfolio.state.operations.find(operation => operation.asset === 'WORLD')!;
    portfolio.confirmOperation(world.id, { amountCents: 10000, effectiveAt: '2026-12-12' });
    expect(portfolio.getDashboard().valuations.find(value => value.block === 'V3')?.valueCents).toBe(135000);
    portfolio.recordValuation({ block: 'V3', amountCents: 136000, effectiveAt: '2026-12-13' });
    expect(portfolio.getDashboard().valuations.find(value => value.block === 'V3')?.valueCents).toBe(136000);
    expect(portfolio.getDashboard().performance.contributedCents).toBe(200000);
  });

  it('normalizes old global states without holding inputs', () => {
    const old = initialGlobalState(); delete old.holdingRecords;
    const portfolio = new GlobalPortfolioEngine(old, { now });
    expect(portfolio.state.holdingRecords).toEqual([]);
    expect(portfolio.getDashboard().performance.currentValueCents).toBeNull();
    expect(portfolio.getProjection({ pessimistic: 0, median: 0, optimistic: 0 })[0]?.medianCents).toBe(1200000);
  });
});
