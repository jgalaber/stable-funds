import type { GlobalBlock, GlobalOperation } from './types.js';

export const GLOBAL_BLOCKS = ['V3', 'STOCK', 'HEALTHCARE', 'GOLD', 'EUROPE', 'EMERGING_MARKETS', 'BITCOIN'] as const satisfies readonly GlobalBlock[];

export function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${label} must be non-negative safe integer cents`);
}

export function assertDate(value: string, label = 'date'): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new RangeError(`${label} must be a real YYYY-MM-DD date`);
  }
}

export function assertMonth(value: string): void {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value)) throw new RangeError('month must use YYYY-MM');
}

export function activeRemaining(operation: GlobalOperation): number {
  return ['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED'].includes(operation.status) ? operation.remainingCents : 0;
}

export function copy<T>(value: T): T {
  return structuredClone(value);
}
