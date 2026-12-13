import { describe, expect, it } from 'vitest';
import { composition, illustrationRates, ProjectionService } from './projection.js';

describe('Projection simulator', () => {
  it('fills only missing assumptions without changing stored inputs', () => {
    const saved = { pessimistic: null, median: null, optimistic: null };
    expect(illustrationRates(saved)).toEqual({ pessimistic: 0.02, median: 0.05, optimistic: 0.08 });
    expect(saved.median).toBeNull();
    expect(illustrationRates({ ...saved, optimistic: -1 })).toEqual({ pessimistic: -1, median: -1, optimistic: -1 });
    expect(illustrationRates({ ...saved, median: 0 }).median).toBe(0);
  });

  it('matches an independent annuity formula and distinguishes capital from cost', () => {
    const years = Array.from({ length: 21 }, (_, year) => year);
    const rows = new ProjectionService().project(100000, 180000, { pessimistic: -1, median: 0, optimistic: 0.05 }, 160000, years);
    expect(rows[0]).toMatchObject({ contributedCents: 160000, pessimisticCents: 180000, medianCents: 180000 });
    expect(rows[1]).toMatchObject({ contributedCents: 1360000, pessimisticCents: 100000, medianCents: 1380000 });
    for (const p of rows) {
      const growth = 1.05 ** p.year;
      expect(p.optimisticCents).toBe(Math.round(180000 * growth + 100000 * (growth - 1) / (1.05 ** (1 / 12) - 1)));
    }
  });

  it('measures generated share of final value and lost share of contributions', () => {
    expect(composition(30000, 40000)).toEqual({ contributed: 30000, value: 40000, difference: 10000, share: 0.25 });
    expect(composition(40000, 30000)).toMatchObject({ difference: -10000, share: 0.25 });
    expect(composition(0, 0).share).toBe(0);
    expect(composition(100, 0).share).toBe(1);
    expect(composition(0, 100).share).toBe(1);
  });

  it('rejects unsafe values and out of range horizons', () => {
    const service = new ProjectionService();
    const rates = { pessimistic: 0, median: 0, optimistic: 500 };
    expect(() => service.project(100000, 1000, rates)).toThrow();
    expect(() => service.project(0, 0, rates, 0, [-1])).toThrow();
  });
});
