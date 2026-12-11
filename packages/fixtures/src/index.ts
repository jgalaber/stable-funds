import type { MarketRow } from '@stable-funds/contracts';
import { isNyseSession } from '@stable-funds/infrastructure/market';

export const SYNTHETIC_DATA_NOTICE = 'SYNTHETIC DEVELOPMENT FIXTURE — deterministic invented prices, not historical market data or evidence of returns.';
export const SYNTHETIC_SOURCE = 'SYNTHETIC_DEVELOPMENT_ONLY';

export interface SyntheticMarketOptions {
  sessions?: number;
  start?: string;
  flat?: boolean;
}

/** Invented growth, crash, structural defence and recovery on real session dates. */
export function createSyntheticMarketRows(options: SyntheticMarketOptions = {}): MarketRow[] {
  const count = options.sessions ?? 780;
  const start = options.start ?? '2018-01-02';
  if (!Number.isSafeInteger(count) || count < 1 || count > 100_000) throw new Error('sessions must be an integer in [1,100000]');
  const cursor = new Date(`${start}T00:00:00.000Z`);
  if (!Number.isFinite(cursor.getTime()) || cursor.toISOString().slice(0, 10) !== start) throw new Error('Invalid synthetic start date');
  const rows: MarketRow[] = [];
  while (rows.length < count) {
    const session = cursor.toISOString().slice(0, 10);
    if (isNyseSession(session)) {
      const i = rows.length;
      let cycle: number;
      if (i < 270) cycle = 1 + i * 0.001;
      else if (i < 325) cycle = 1.27 * (1 - 0.58 * (i - 270) / 55);
      else if (i < 465) cycle = 1.27 * (0.42 + 0.72 * (i - 325) / 140);
      else if (i < 565) cycle = 1.4478 * (1 + 0.001 * (i - 465));
      else if (i < 610) cycle = 1.59258 * (1 - 0.28 * (i - 565) / 45);
      else cycle = 1.1466576 * (1 + 0.003 * (i - 610));
      const noise = Math.sin(i * 1.7) * 0.003 + Math.sin(i * 0.31) * 0.004;
      const ndx = options.flat ? 100 : 100 * cycle * (1 + noise);
      const world = options.flat ? 100 : 100 * (0.48 + 0.52 * cycle + i * 0.00017) * (1 + noise * 0.4);
      const sp500 = options.flat ? 100 : 100 * (0.35 + 0.65 * cycle + i * 0.00022) * (1 + noise * 0.65);
      rows.push({
        session, ndxCloseUsd: ndx, worldEur: world, sp500Eur: sp500,
        nasdaqEur: options.flat ? 100 : ndx * (1 + Math.sin(i * 0.013) * 0.025),
        source: SYNTHETIC_SOURCE, sourceRevision: `synthetic-v1-${options.flat ? 'flat' : 'cycles'}`,
        fetchedAt: `${session}T23:59:59.999Z`, complete: true, synthetic: true,
      });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return rows;
}
