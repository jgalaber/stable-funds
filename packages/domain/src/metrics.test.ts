import { describe, expect, it } from 'vitest';
import type { NavPoint } from '@stable-funds/contracts';
import { calculateMetrics } from './index.js';

// SYNTHETIC accounting fixtures, not a reconstruction of historical performance.
function point(session: string, nav: number, equityCents = 100000, externalFlowCents = 0): NavPoint {
  return { session, nav, equityCents, externalFlowCents, positions: { WORLD: equityCents, SP500: 0, NASDAQ: 0, CASH: 0 }, transitCents: 0 };
}

describe('flow-adjusted NAV metrics', () => {
  it('150 EUR external contribution increases equity but not NAV, TWR or profit', () => {
    const result = calculateMetrics([point('2026-01-02', 1, 500000), point('2026-01-05', 1, 515000, 15000)]);
    expect(result.initialCapitalCents).toBe(500000);
    expect(result.contributedCents).toBe(515000);
    expect(result.finalEquityCents).toBe(515000);
    expect(result.profitCents).toBe(0);
    expect(result.twr).toBe(0);
    expect(result.xirr).toBeCloseTo(0, 9);
    expect(result.annualizedTwr).toBeNull();
  });
  it('internal transfer is not contribution; commissions lower NAV', () => {
    const result = calculateMetrics([point('2026-01-02', 1, 500000), point('2026-01-05', 0.999, 499500)]);
    expect(result.contributedCents).toBe(500000);
    expect(result.profitCents).toBe(-500);
    expect(result.twr).toBeCloseTo(-0.001);
    expect(result.maxDrawdown).toBeCloseTo(-0.001);
  });
  it('uses full precision NAV rather than penny-rounded equity returns', () => {
    const result = calculateMetrics([point('2026-01-02', 1, 1), point('2026-01-05', 1.000000000123, 1)]);
    expect(result.twr).toBeCloseTo(0.000000000123, 15);
  });
  it('sorts sessions, adjusts NAV baseline and excludes double-counting initial capital flow', () => {
    const first = point('2024-01-01', 2, 100000, 100000);
    const last = point('2025-01-01', 2.2, 110000);
    const result = calculateMetrics([last, first], [{ session: first.session, amountCents: 100000 }]);
    expect(result.twr).toBeCloseTo(0.1);
    expect(result.contributedCents).toBe(100000);
    expect(result.annualizedTwr).toBeCloseTo(1.1 ** (365.25 / 366) - 1);
    expect(result.xirr).toBeCloseTo(1.1 ** (365 / 366) - 1);
  });
  it('annualizes TWR only after one year; XIRR is distinct from TWR', () => {
    const points = [point('2025-01-01', 1, 100000), point('2025-07-01', 1.1, 210000, 100000), point('2026-01-02', 1.21, 231000)];
    const result = calculateMetrics(points);
    expect(result.twr).toBeCloseTo(0.21);
    expect(result.annualizedTwr).not.toBeNull();
    expect(result.xirr).not.toBeCloseTo(result.annualizedTwr!, 3);
    expect(calculateMetrics(points.slice(0, 2)).annualizedTwr).toBeNull();
  });
  it('drawdown dates record the worst peak/trough and first recovery, not raw equity', () => {
    const points = [
      point('2024-01-01', 1, 100000), point('2024-02-01', 1.2, 120000),
      point('2024-03-01', 0.9, 190000, 100000), point('2024-04-01', 1.0, 200000),
      point('2024-05-01', 1.2, 240000), point('2024-06-01', 1.3, 260000),
    ];
    const result = calculateMetrics(points);
    expect(result.maxDrawdown).toBeCloseTo(-0.25);
    expect(result.peakDate).toBe('2024-02-01');
    expect(result.troughDate).toBe('2024-03-01');
    expect(result.recoveryDate).toBe('2024-05-01');
  });
  it('computes sample risk metrics, downside rf0, Calmar and annual boundary returns', () => {
    const points = [point('2023-12-29', 1), point('2024-01-02', 1.1), point('2024-07-01', 0.99), point('2024-12-31', 1.188)];
    const result = calculateMetrics(points);
    const returns = [0.1, -0.1, 0.2];
    const mean = returns.reduce((a, b) => a + b) / 3;
    const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 2;
    expect(result.volatility).toBeCloseTo(Math.sqrt(variance * 252));
    expect(result.sharpe).toBeCloseTo(mean * 252 / Math.sqrt(variance * 252));
    expect(result.sortino).toBeCloseTo(mean * 252 / Math.sqrt(0.01 / 3 * 252));
    expect(result.calmar).toBeCloseTo(result.annualizedTwr! / 0.1);
    expect(result.annual.find(year => year.year === 2024)!.return).toBeCloseTo(0.188);
    expect(result.annual.find(year => year.year === 2024)!.maxDrawdown).toBeCloseTo(-0.1);
  });
  it('insufficient observations and zero risk produce unavailable rather than fictitious zero ratios', () => {
    const empty = calculateMetrics([]);
    expect(empty.twr).toBeNull();
    expect(empty.xirr).toBeNull();
    const single = calculateMetrics([point('2026-01-02', 1)]);
    expect(single.twr).toBeNull();
    expect(single.volatility).toBeNull();
    const flat = calculateMetrics([point('2026-01-02', 1), point('2026-01-05', 1), point('2026-01-06', 1)]);
    expect(flat.volatility).toBe(0);
    expect(flat.sharpe).toBeNull();
    expect(flat.sortino).toBeNull();
    expect(flat.calmar).toBeNull();
  });
  it('rejects duplicate sessions, bad dates, unsafe cents and invalid NAV', () => {
    expect(() => calculateMetrics([point('2026-01-02', 1), point('2026-01-02', 1)])).toThrow('Duplicate');
    expect(() => calculateMetrics([point('2026-02-30', 1)])).toThrow();
    expect(() => calculateMetrics([point('2026-01-02', NaN)])).toThrow();
    expect(() => calculateMetrics([point('2026-01-02', 1, Number.MAX_SAFE_INTEGER + 1)])).toThrow();
    expect(() => calculateMetrics([point('2026-01-02', 1)], [{ session: '2025-01-01', amountCents: 1 }])).toThrow('outside');
  });
});

describe('XIRR root availability', () => {
  it('returns unavailable instead of annualizing less than a full year', () => {
    const dayTrade = [point('2026-12-08', 1, 500000), point('2026-12-09', 1.001884, 500942)];
    expect(calculateMetrics(dayTrade).xirr).toBeNull();
    expect(calculateMetrics(dayTrade).twr).toBeCloseTo(0.001884);
    const fullYear = [point('2025-12-08', 1, 500000), point('2026-12-09', 1.1, 550000)];
    expect(calculateMetrics(fullYear).xirr).not.toBeNull();
  });
  it('uses actual365 dated cash flows and terminal value', () => {
    expect(calculateMetrics([point('2021-01-01', 1, 10000), point('2022-01-02', 1.1, 11000)]).xirr).toBeCloseTo(Math.expm1(Math.log(1.1) * 365 / 366), 9);
    expect(calculateMetrics([point('2021-01-01', 1, 10000), point('2022-01-02', 0.5, 5000)]).xirr).toBeCloseTo(Math.expm1(Math.log(0.5) * 365 / 366), 9);
  });
  it('returns null for the ambiguous -100,+230,-132 pattern (10% and20% roots)', () => {
    const points = [point('2021-01-01', 1, 10000), point('2022-01-01', 1, 10000, -23000), point('2023-01-01', 1, 10000, 23200)];
    expect(calculateMetrics(points).xirr).toBeNull();
  });
  it('finds a unique root even with multiple sign changes', () => {
    // Polynomial -100+50d-10d²+100d³ is strictly increasing for d>0.
    const points = [point('2021-01-01', 1, 10000), point('2022-01-01', 1, 10000, -5000), point('2023-01-01', 1, 10000, 1000), point('2024-01-01', 1, 10000)];
    const result = calculateMetrics(points).xirr;
    expect(result).not.toBeNull();
    const discount = 1 / (1 + result!);
    expect(-100 + 50 * discount - 10 * discount ** 2 + 100 * discount ** 3).toBeCloseTo(0, 7);
  });
  it('returns null when no root or dates are insufficient', () => {
    expect(calculateMetrics([point('2021-01-01', 1, 10000), point('2022-01-01', 1, 10000, 20000)]).xirr).toBeNull();
    expect(calculateMetrics([point('2021-01-01', 1, 10000)]).xirr).toBeNull();
  });
  it('does not present an ill-conditioned double root as a reliable unique XIRR', () => {
    const points = [point('2021-01-01', 1, 10000), point('2022-01-01', 1, 10000, -20000), point('2023-01-01', 1, 10000, 20000)];
    expect(calculateMetrics(points).xirr).toBeNull();
  });
  it('groups same-day flows before solving, without changing their net contribution', () => {
    const points = [point('2021-01-01', 1, 10000), point('2022-01-01', 1, 15000)];
    const result = calculateMetrics(points, [{ session: '2022-01-01', amountCents: 7000 }, { session: '2022-01-01', amountCents: -2000 }]);
    expect(result.contributedCents).toBe(15000);
    expect(result.xirr).toBeCloseTo(0, 9);
  });
});
