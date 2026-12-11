import { describe, expect, it } from 'vitest';
import { sma, momentum, sampleCovariance, decide, initialState } from './index.js';

// SYNTHETIC equally spaced values: not market data.
describe('indicator definitions', () => {
  it('SMA includes current close and exactly the latest window', () => {
    expect(sma([1000, 1, 2, 3], 3)).toBe(2);
    expect(sma(Array.from({ length: 201 }, (_, i) => i), 200)).toBeCloseTo(100.5);
    expect(() => sma([1, 2], 3)).toThrow('Insufficient');
    expect(() => sma([1, NaN], 2)).toThrow();
    expect(() => sma([1], 0)).toThrow();
  });
  it('126-session momentum requires 127 prices, not 126', () => {
    const prices = Array.from({ length: 127 }, (_, i) => 100 + i);
    expect(momentum(prices, 126)).toBeCloseTo(1.26);
    expect(() => momentum(prices.slice(1), 126)).toThrow('window+1');
    expect(() => momentum([0, 1], 1)).toThrow();
    expect(() => momentum([1, Infinity], 1)).toThrow();
  });
  it('covariance uses samples denominator n-1, annualization252 and WORLD,NASDAQ,SP500 columns', () => {
    const simple = sampleCovariance([[0.01, 0.02, -0.01], [0.03, 0.06, -0.03]], 1);
    expect(simple[0]![0]).toBeCloseTo(0.0002, 14);
    expect(simple[0]![1]).toBeCloseTo(0.0004, 14);
    expect(simple[1]![1]).toBeCloseTo(0.0008, 14);
    expect(simple[0]![2]).toBeCloseTo(-0.0002, 14);
    const observations = Array.from({ length: 63 }, (_, i) => [i * 0.001, i * 0.002, -i * 0.001]);
    const matrix = sampleCovariance(observations);
    // Variance of integers0..62, denominator62: n(n+1)/12 =336.
    expect(matrix[0]![0]).toBeCloseTo(336 * 1e-6 * 252, 12);
    expect(matrix[0]![1]).toBeCloseTo(matrix[0]![0]! * 2, 12);
    expect(matrix[0]![2]).toBeCloseTo(-matrix[0]![0]!, 12);
    expect(matrix[1]![0]).toBe(matrix[0]![1]);
  });
  it('constant returns produce zero covariance; rejects malformed inputs', () => {
    expect(sampleCovariance([[0, 0, 0], [0, 0, 0]])).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
    expect(() => sampleCovariance([[1, 2, 3]])).toThrow();
    expect(() => sampleCovariance([[1, 2], [2, 3]])).toThrow();
    expect(() => sampleCovariance([[1, NaN, 3], [2, 3, 4]])).toThrow();
    expect(() => sampleCovariance([[1, 2, 3], [2, 3, 4]], 0)).toThrow();
  });
  it('rejects nonsymmetric and non-positive-semidefinite covariance before decisions', () => {
    const snapshot = {
      session: '2026-01-30', isCompleteMonthEnd: true, ndxCloseUsd: 100, ndxSma200Usd: 90,
      coreCloseEur: { WORLD: 100, SP500: 100 }, coreSma200Eur: { WORLD: 90, SP500: 90 },
      momentum126: { WORLD: 0, SP500: 0 }, covariance63Annualized: [[1, 2, 0], [2, 1, 0], [0, 0, 1]], sourceRevision: 'SYNTHETIC-invalid-cov-v1',
    };
    expect(() => decide(initialState(), snapshot)).toThrow('positive semidefinite');
    expect(() => decide(initialState(), { ...snapshot, covariance63Annualized: [[1, 0.5, 0], [0, 1, 0], [0, 0, 1]] })).toThrow('symmetric');
  });
});
