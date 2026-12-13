import { describe, expect, it } from 'vitest';
import type { MarketSnapshot } from '@stable-funds/contracts';
import { decide, initialState, V9_CONFIG, validateConfig } from './index.js';

function close(price = 100, nasdaqRatio = 1, vol = .10): MarketSnapshot {
  return {
    session: '2026-01-30', isCompleteMonthEnd: true, ndxCloseUsd: price, ndxSma200Usd: 90,
    coreCloseEur: { WORLD: 95, SP500: 101 }, coreSma200Eur: { WORLD: 100, SP500: 100 },
    momentum126: { WORLD: 0, SP500: 0 }, sourceRevision: 'SYNTHETIC-V9',
    covariance63Annualized: Array.from({ length: 3 }, () => Array(3).fill(vol ** 2)),
    v9: { ndxHigh756Usd: 100, worldCloseEur: 101, worldSma200Eur: 100, ratios126: { WORLD: 1, SP500: 1, NASDAQ: nasdaqRatio } },
  };
}

describe('V9 frozen targets', () => {
  it('validates identity and rejects missing indicators or changed risk parameters', () => {
    expect(validateConfig(V9_CONFIG)).toEqual(V9_CONFIG);
    expect(() => validateConfig({ ...V9_CONFIG, nasdaqFloorBps: 1500 })).toThrow();
    expect(() => validateConfig({ ...V9_CONFIG, contributionRiskCapBps: 7500 })).toThrow();
    expect(() => decide(initialState(), { ...close(), v9: undefined }, V9_CONFIG)).toThrow();
  });

  it('uses the World price in the model and funds the floor only from available core after scaling', () => {
    expect(decide(initialState(), close(100, 1, .30), V9_CONFIG).target)
      .toEqual({ WORLD: 2500, NASDAQ: 5000, SP500: 0, CASH: 2500 });
    const blocked = close();
    blocked.v9!.worldCloseEur = 100;
    expect(decide(initialState(), blocked, V9_CONFIG).target.CASH).toBe(10000);
  });

  it('does not refill the core after the weak-Nasdaq cap and freezes it until month-end', () => {
    const first = decide(initialState(), close(75, .95, .45), V9_CONFIG);
    expect(first.target).toEqual({ WORLD: 0, NASDAQ: 3750, SP500: 0, CASH: 6250 });
    const bounce = { ...close(90), session: '2026-02-02', isCompleteMonthEnd: false };
    const next = decide(first.state, bounce, V9_CONFIG);
    expect(next.target).toEqual(first.target);
    expect(next.state.correctionStage).toBe(3);
    const released = decide(next.state, { ...close(90), session: '2026-02-27' }, V9_CONFIG);
    expect(released.target.NASDAQ).toBe(10000);
  });

  it('tests weakness against the newly selected core and applies the cap before volatility', () => {
    const snapshot = close(75, 1.01, .30);
    snapshot.v9!.ratios126 = { WORLD: 1, SP500: 1.04, NASDAQ: 1.01 };
    const decision = decide(initialState(), snapshot, V9_CONFIG);
    expect(decision.state.selectedCore).toBe('SP500');
    expect(decision.target).toEqual({ WORLD: 0, SP500: 0, NASDAQ: 5000, CASH: 5000 });
    expect(decision.reasonCodes).toContain('NASDAQ_RELATIVE_GUARD');
  });

  it('vetoes at 35%, persists on a bounce and unlocks only at a qualifying month-end', () => {
    const crash = decide(initialState(), close(65), V9_CONFIG);
    expect(crash.target.CASH).toBe(10000);
    const day = decide(crash.state, { ...close(95), session: '2026-02-02', isCompleteMonthEnd: false }, V9_CONFIG);
    expect(day.target.CASH).toBe(10000);
    const end = decide(day.state, { ...close(90), session: '2026-02-27' }, V9_CONFIG);
    expect(end.target.NASDAQ).toBe(10000);
  });
});
