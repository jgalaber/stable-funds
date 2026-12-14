import { describe, expect, it } from 'vitest';
import { GlobalPortfolioEngine, initialGlobalState, type V3Evaluation } from './index.js';

const effectiveAt = '2026-12-11';
const now = () => new Date(effectiveAt + 'T12:00:00Z');
const evaluation: V3Evaluation = {
  asOf: '2026-12-10', executionNotBefore: effectiveAt, nextContributionSession: null,
  target: { WORLD: 2500, NASDAQ: 5000, SP500: 2500, CASH: 0 },
  dataStatus: 'CURRENT', signal: null, signalDetail: null,
};
const input = { effectiveAt, instrumentId: 'bitcoin-etp', grossCents: 20000, costCents: 10000, feesCents: 100, taxReserveCents: 1900 };
function example(btc = 40000, market = evaluation) {
  const engine = new GlobalPortfolioEngine(initialGlobalState(), { now, evaluation: market });
  engine.recordHolding({ effectiveAt, instrumentId: 'bitcoin-etp', kind: 'OPENING', valueCents: btc, investedCents: 20000 });
  for (const [block, amountCents] of [['BITCOIN', btc], ['STOCK', 200000], ['V3', 800000 - btc], ['GOLD', 100000], ['HEALTHCARE', 100000], ['EUROPE', 50000], ['EMERGING_MARKETS', 50000]] as const) {
    engine.recordValuation({ block, amountCents, effectiveAt });
  }
  return engine;
}

describe('Bitcoin to V9', () => {
  it('uses the full portfolio for the unrounded 2.5% threshold and excludes future contributions', () => {
    expect(example(32499).getDashboard().bitcoin.suggestedCents).toBe(0);
    expect(example(32500).getDashboard().bitcoin.suggestedCents).toBe(6500);
    const engine = example();
    engine.createMonthlyPlan('2027-01');
    expect(engine.getDashboard().bitcoin).toMatchObject({ baseCents: 1300000, suggestedCents: 14000 });
    expect(engine.getDashboard().bitcoin.weight).toBeCloseTo(40000 / 1300000);
    engine.createMonthlyPlan('2026-12');
    expect(engine.getDashboard().bitcoin.baseCents).toBe(1400000);
    const plans = engine.state.plans;
    engine.recordBitcoinSale(input);
    engine.refreshPlan('global-2026-12');
    expect(engine.state.plans).toEqual(plans);
  });

  it('only removes sold cost from basis, reserves tax once and preserves value through partial fills and snapshots', () => {
    const engine = example();
    engine.recordBitcoinSale(input);
    const dash = engine.getDashboard();
    expect(dash.holdings.find(h => h.instrumentId === input.instrumentId)).toMatchObject({ investedCents: 10000, valueCents: 20000 });
    expect(dash.bitcoin.sales[0]).toMatchObject({ gainCents: 9900, netCents: 18000 });
    expect(dash.bitcoin).toMatchObject({ baseCents: 1298000, cashCents: 18000, valueCents: 20000 });
    const check = { contributedCents: 20000, currentValueCents: 1298000 };
    expect(dash.performance).toMatchObject({ ...check, pendingCents: 18000 });
    const orders = dash.bitcoin.sales[0]!.orders;
    expect(Object.fromEntries(orders.map(o => [o.asset, o.targetCents]))).toEqual({ WORLD: 4500, SP500: 4500, NASDAQ: 9000 });
    engine.saveInstrument({ ...engine.state.instruments[0]!, asset: 'SP500', isin: 'LU0880062913', id: 'test-sp' });
    engine.confirmOperation(orders[0]!.id, { amountCents: 2000, effectiveAt });
    expect(engine.getDashboard().performance).toMatchObject({ ...check, pendingCents: 16000 });
    engine.recordValuation({ block: 'V3', amountCents: 762000, effectiveAt });
    engine.recordValuation({ block: 'BITCOIN', amountCents: 20000, effectiveAt });
    for (const order of engine.getDashboard().bitcoin.sales[0]!.orders) {
      engine.confirmOperation(order.id, { amountCents: order.remainingCents, effectiveAt });
    }
    expect(engine.getDashboard().performance).toMatchObject({ ...check, pendingCents: 0 });
    expect(engine.getDashboard().bitcoin).toMatchObject({ cashCents: 0, baseCents: 1298000, valueCents: 20000 });
  });

  it('does not recommend a Bitcoin sale with stale data and keeps stale proceeds in cash', () => {
    const stale = example(40000, { ...evaluation, dataStatus: 'STALE' });
    expect(stale.getDashboard().bitcoin.suggestedCents).toBe(0);
    stale.recordBitcoinSale(input);
    const sale = stale.getDashboard().bitcoin.sales[0]!;
    expect(sale.orders).toHaveLength(0);
    expect(sale.pendingCents).toBe(18000);
    const engine = new GlobalPortfolioEngine(stale.state, { now, evaluation: { ...evaluation, executionNotBefore: '2026-12-14' } });
    engine.prepareBitcoin(sale.id);
    engine.prepareBitcoin(sale.id);
    expect(engine.state.operations).toHaveLength(4);
    expect(() => engine.confirmOperation(engine.state.operations[1]!.id, { effectiveAt, amountCents: 100 })).toThrow();
  });

  it('allows real losses even if other blocks are missing and never estimates the weight from partial data', () => {
    const engine = new GlobalPortfolioEngine(initialGlobalState(), { now });
    engine.recordHolding({ effectiveAt, instrumentId: input.instrumentId, kind: 'OPENING', valueCents: 20000, investedCents: 25000 });
    engine.recordBitcoinSale({ ...input, costCents: 25000, taxReserveCents: 0 });
    const review = engine.getDashboard().bitcoin;
    expect(review.weight).toBeNull();
    expect(review.sales[0]).toMatchObject({ gainCents: -5100, pendingCents: 19900 });
  });

  it('rejects duplicate sales, overspending and invalid dates, funds or amounts atomically', () => {
    const engine = example();
    for (const patch of [{ grossCents: 40001 }, { costCents: 20001 }, { effectiveAt: '2026-12-10' }, { effectiveAt: '2026-12-12' }, { taxReserveCents: 19900 }, { feesCents: -1 }, { instrumentId: 'gold-etc' }]) {
      expect(() => engine.recordBitcoinSale({ ...input, ...patch })).toThrow();
    }
    expect(engine.state.operations).toHaveLength(0);
    engine.recordBitcoinSale(input);
    const original = engine.state;
    const id = original.operations[1]!.id;
    expect(() => engine.recordBitcoinSale(input)).toThrow();
    expect(() => engine.submitOperation(id, { effectiveAt, amountCents: 200 })).toThrow();
    expect(() => engine.confirmOperation(id, { effectiveAt, amountCents: 4501 })).toThrow();
    expect(() => engine.cancelOperation(id, 'test')).toThrow();
    expect(engine.state).toEqual(original);
  });
});

it('keeps the annual review balanced without generating a second bitcoin sale', () => {
  const engine = example();
  engine.saveInstrument({ id: 'test-stock', asset: 'STOCK:AAPL', isin: 'US0378331005', name: 'Test', entity: 'Test', kind: 'STOCK', currency: 'USD', taxDeferred: false, costBps: null });
  engine.saveInstrument({ ...engine.state.instruments[0]!, asset: 'HEALTHCARE', isin: 'LU0880062913', id: 'test-health' });
  engine.saveInstrument({ ...engine.state.instruments[0]!, asset: 'EUROPE', isin: 'IE00B4K48X80', id: 'test-europe' });
  engine.saveInstrument({ ...engine.state.instruments[0]!, asset: 'EMERGING_MARKETS', isin: 'IE00B3VVMM84', id: 'test-em' });
  const review = engine.annualReview();
  expect(review.available).toBe(true);
  expect(review.operations.length).toBeGreaterThan(0);
  expect(review.operations.some(item => item.block === 'BITCOIN')).toBe(false);
  expect(review.operations.reduce((sum, item) => sum + (item.originAsset ? -1 : 1) * item.amountCents, 0)).toBe(0);
});
