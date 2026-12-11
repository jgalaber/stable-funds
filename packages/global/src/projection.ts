import type { ProjectionPoint, ProjectionScenario } from './types.js';
import { assertCents } from './utils.js';

export const PROJECTION_YEARS = [1, 3, 5, 7, 10, 15, 20] as const;

function annualRate(value: number | null): void {
  if (value !== null && (!Number.isFinite(value) || value < -1)) throw new RangeError('Projection rates must be null or finite annual ratios >= -1');
}

export class ProjectionService {
  project(
    monthlyContributionCents: number,
    initialValueCents: number | null,
    rates: ProjectionScenario,
    initialContributedCents = initialValueCents ?? 0,
  ): ProjectionPoint[] {
    assertCents(monthlyContributionCents, 'monthlyContributionCents');
    if (initialValueCents !== null) assertCents(initialValueCents, 'initialValueCents');
    assertCents(initialContributedCents, 'initialContributedCents');
    annualRate(rates.pessimistic);
    annualRate(rates.median);
    annualRate(rates.optimistic);
    return PROJECTION_YEARS.map(year => {
      const contributedCents = initialContributedCents + monthlyContributionCents * 12 * year;
      assertCents(contributedCents, 'projected contributedCents');
      return {
        year,
        contributedCents,
        pessimisticCents: this.value(year, monthlyContributionCents, initialValueCents, rates.pessimistic),
        medianCents: this.value(year, monthlyContributionCents, initialValueCents, rates.median),
        optimisticCents: this.value(year, monthlyContributionCents, initialValueCents, rates.optimistic),
      };
    });
  }

  private value(year: number, contribution: number, initial: number | null, rate: number | null): number | null {
    if (rate === null || initial === null) return null;
    const monthlyRate = Math.pow(1 + rate, 1 / 12) - 1;
    let value = initial;
    for (let month = 0; month < year * 12; month += 1) value = value * (1 + monthlyRate) + contribution;
    if (!Number.isFinite(value) || !Number.isSafeInteger(Math.round(value)) || value < 0) throw new RangeError('Projection exceeds safe EUR cents');
    return Math.round(value);
  }
}
