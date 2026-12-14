import { GLOBAL_WEIGHTS_BPS, GLOBAL_WEIGHTS_V1_BPS } from './config.js';
import type { GlobalAllocationVersion, GlobalBlock, GlobalConfig } from './types.js';
import { assertCents, GLOBAL_BLOCKS } from './utils.js';


/** Largest-remainder apportionment without multiplying the full amount by a weight. */
export function apportion<T extends string>(totalCents: number, weights: Readonly<Record<T, number>>, keys: readonly T[]): Record<T, number> {
  assertCents(totalCents, 'totalCents');
  const weightSum = keys.reduce((sum, key) => sum + weights[key], 0);
  if (weightSum !== 10000 || keys.some(key => !Number.isSafeInteger(weights[key]) || weights[key] < 0)) {
    throw new RangeError('Weights must be non-negative integer basis points summing to 10000');
  }
  const quotient = Math.floor(totalCents / 10000);
  const remainder = totalCents % 10000;
  const rows = keys.map((key, index) => {
    const base = quotient * weights[key];
    const extra = remainder * weights[key];
    return { key, index, value: base + Math.floor(extra / 10000), fraction: extra % 10000 };
  });
  let left = totalCents - rows.reduce((sum, row) => sum + row.value, 0);
  for (const row of [...rows].sort((a, b) => b.fraction - a.fraction || a.index - b.index)) {
    if (left === 0) break;
    row.value += 1;
    left -= 1;
  }
  return Object.fromEntries(rows.map(row => [row.key, row.value])) as Record<T, number>;
}

export class AllocationService {
  readonly weightsBps: Readonly<Record<GlobalBlock, number>>;

  constructor(readonly allocationVersion: GlobalAllocationVersion = 'V2') {
    if (allocationVersion !== 'V1' && allocationVersion !== 'V2') throw new RangeError('Unknown global allocation version');
    this.weightsBps = allocationVersion === 'V1' ? GLOBAL_WEIGHTS_V1_BPS : GLOBAL_WEIGHTS_BPS;
  }

  allocateMonthly(totalCents: number): Record<GlobalBlock, number> {
    return apportion(totalCents, this.weightsBps, GLOBAL_BLOCKS);
  }

  v3Budget(config: GlobalConfig): number {
    if (config.allocationVersion !== this.allocationVersion || GLOBAL_BLOCKS.some(block => config.weightsBps[block] !== this.weightsBps[block])) {
      throw new RangeError('Allocation version does not match configuration');
    }
    return this.allocateMonthly(config.monthlyTotalCents).V3;
  }
}
