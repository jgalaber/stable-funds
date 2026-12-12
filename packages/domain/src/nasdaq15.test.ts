import { describe, expect, it } from 'vitest';
import type { MarketSnapshot, StrategyState } from '@stable-funds/contracts';
import { NASDAQ15_CONFIG, NASDAQ15_DCA100_CONFIG, calculateContribution, createStrategyConfig, decide, initialState } from './index.js';

// SYNTHETIC scenarios only: not market observations or performance claims.
const covariance = (sigma: number) => Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => sigma * sigma));
const state = (overrides: Partial<StrategyState> = {}): StrategyState => ({
  ...initialState(), athUsd: 100, covariance63: covariance(0.15), covarianceAsOf: '2026-10-30', lastProcessedSession: '2026-10-30', ...overrides,
});
const snapshot = (overrides: Partial<MarketSnapshot> = {}): MarketSnapshot => ({
  session: '2026-11-30', isCompleteMonthEnd: true, ndxCloseUsd: 100, ndxSma200Usd: 90,
  coreCloseEur: { WORLD: 110, SP500: 110 }, coreSma200Eur: { WORLD: 100, SP500: 100 },
  momentum126: { WORLD: 0.1, SP500: 0.1 }, covariance63Annualized: covariance(0.15),
  sourceRevision: 'SYNTHETIC-n15-v1', warmup: 'STRICT', ...overrides,
});

const decideN15 = (previous: StrategyState, current: MarketSnapshot) => decide(previous, current, NASDAQ15_CONFIG);

describe('V3_N15_DCA100', () => {
  it('allocates all new money to target weights without a forced cash reserve', () => {
    const config = createStrategyConfig('V3_N15');
    expect(config).toMatchObject({ strategyId: 'V3_N15_DCA100', strategyVersion: '2.0', contributionPolicyVersion: '2.0', contributionRiskCapBps: 10000 });
    const scenarios = [
      { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 },
      { WORLD: 6000, SP500: 0, NASDAQ: 1500, CASH: 2500 },
      { WORLD: 5000, SP500: 0, NASDAQ: 5000, CASH: 0 },
      { WORLD: 2500, SP500: 0, NASDAQ: 7500, CASH: 0 },
      { WORLD: 0, SP500: 0, NASDAQ: 10000, CASH: 0 },
      { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 },
    ] as const;
    for (const target of scenarios) {
      const allocation = calculateContribution(100000, target, config.contributionRiskCapBps);
      expect(Object.values(allocation).reduce((sum, amount) => sum + amount, 0)).toBe(100000);
      expect(Object.values(allocation).every(amount => Number.isSafeInteger(amount) && amount >= 0)).toBe(true);
      expect(allocation).toEqual({ WORLD: target.WORLD * 10, SP500: 0, NASDAQ: target.NASDAQ * 10, CASH: target.CASH * 10 });
    }
  });

  it('conserves exact cents and preserves every quantitative decision', () => {
    for (const ndxCloseUsd of [100, 85, 80, 75, 65]) {
      const frozen = decide(state(), snapshot({ ndxCloseUsd }), NASDAQ15_CONFIG);
      const current = decide(state(), snapshot({ ndxCloseUsd }), NASDAQ15_DCA100_CONFIG);
      expect(current.state).toEqual(frozen.state);
      expect(current.target).toEqual(frozen.target);
      expect(current.reasonCodes).toEqual(frozen.reasonCodes);
      const allocation = calculateContribution(1, frozen.target, NASDAQ15_DCA100_CONFIG.contributionRiskCapBps);
      expect(Object.values(allocation).reduce((sum, amount) => sum + amount, 0)).toBe(1);
      expect(Object.values(allocation).every(amount => Number.isSafeInteger(amount) && amount >= 0)).toBe(true);
    }
    const excluded = ['strategyId', 'strategyVersion', 'contributionPolicyVersion', 'contributionRiskCapBps', 'initialCapitalCents', 'monthlyContributionCents'];
    expect(Object.fromEntries(Object.entries(NASDAQ15_DCA100_CONFIG).filter(([key]) => !excluded.includes(key))))
      .toEqual(Object.fromEntries(Object.entries(NASDAQ15_CONFIG).filter(([key]) => !excluded.includes(key))));
    expect(NASDAQ15_CONFIG.contributionRiskCapBps).toBe(7500);
    expect(calculateContribution(40000, { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }, NASDAQ15_CONFIG.contributionRiskCapBps))
      .toEqual({ WORLD: 25500, SP500: 0, NASDAQ: 4500, CASH: 10000 });
  });
});

describe('V3_N15_FROZEN_20261210', () => {
  it('allocates 85% core and 15% Nasdaq without a permanent cash reserve', () => {
    const result = decideN15(state(), snapshot());
    expect(result.target).toEqual({ WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 });
    expect(result.reasonCodes).toContain('NASDAQ_15_FROM_AVAILABLE_CORE');
  });
  it('applies volatility scaling before the floor: 60% core / 15% Nasdaq / 25% cash', () => {
    expect(decideN15(state(), snapshot({ covariance63Annualized: covariance(0.25) })).target)
      .toEqual({ WORLD: 6000, SP500: 0, NASDAQ: 1500, CASH: 2500 });
  });
  it('does not add to an existing stage allocation or exceed total risk', () => {
    expect(decideN15(state(), snapshot({ ndxCloseUsd: 85 })).target)
      .toEqual({ WORLD: 5000, SP500: 0, NASDAQ: 5000, CASH: 0 });
  });
  it('cannot fund Nasdaq from a blocked core', () => {
    expect(decideN15(state(), snapshot({ coreCloseEur: { WORLD: 100, SP500: 110 }, covariance63Annualized: covariance(0.2) })).target)
      .toEqual({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 });
  });
  it('structural lock always wins over the Nasdaq floor', () => {
    expect(decideN15(state(), snapshot({ ndxCloseUsd: 65, ndxSma200Usd: 80 })).target)
      .toEqual({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 });
  });
  it('applies the 75% risk cap only to new contributions, in target proportions', () => {
    expect(calculateContribution(40000, { WORLD: 8500, SP500: 0, NASDAQ: 1500, CASH: 0 }))
      .toEqual({ WORLD: 25500, SP500: 0, NASDAQ: 4500, CASH: 10000 });
  });
  it('keeps the frozen identity, default 400 EUR and automatic core', () => {
    expect(NASDAQ15_CONFIG).toMatchObject({ strategyId: 'V3_N15_FROZEN_20261210', strategyVersion: '1.0', monthlyContributionCents: 40000, nasdaqFloorBps: 1500 });
    expect(createStrategyConfig('V3_N15')).toMatchObject({ strategyId: 'V3_N15_DCA100', strategyVersion: '2.0', contributionRiskCapBps: 10000 });
    expect(() => createStrategyConfig('V3_N15', 500000, 40000, 'WORLD')).toThrow('momentum');
    expect(createStrategyConfig('V3_BALANCED')).not.toHaveProperty('nasdaqFloorBps');
  });
});
