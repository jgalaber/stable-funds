import type { MarketRow, MarketSnapshot } from '@stable-funds/contracts';
import { V9_HIGH_SESSIONS, momentum, sampleCovariance, sma } from '@stable-funds/domain';
import { isCompleteMonthEnd } from './calendar.js';
import { validateMarketRows } from './dataset.js';

export interface SnapshotOptions { warmup: 'STRICT' | 'RESEARCH_PERMISSIVE'; asOf: string }
export function buildSnapshots(rows: readonly MarketRow[], options: SnapshotOptions): MarketSnapshot[] {
  if (!['STRICT', 'RESEARCH_PERMISSIVE'].includes(options.warmup)) throw new Error('Unknown snapshot warmup mode');
  validateMarketRows(rows, options.asOf);
  if (options.warmup === 'STRICT' && rows.length < 253) throw new Error('STRICT requires at least 252 prior common sessions and the evaluated close');
  return computeIndicators(rows, options.warmup, session => isCompleteMonthEnd(session, options.asOf));
}

// Internal calculation shared with the offline reference checker. The public
// buildSnapshots entry point always validates provenance, calendar and close.
export function computeIndicators(rows: readonly MarketRow[], warmup: SnapshotOptions['warmup'], isMonthEnd: (session: string) => boolean): MarketSnapshot[] {
  const ndx: number[] = [], world: number[] = [], worldTrend: number[] = [], spy: number[] = [];
  const returns: number[][] = [], snapshots: MarketSnapshot[] = [];
  // The maximum must expire even when the previous high is never regained.
  const highs: number[] = [];
  let covariance: MarketSnapshot['covariance63Annualized'] = null;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    ndx.push(row.ndxCloseUsd); world.push(row.worldEur); worldTrend.push(row.worldTrendEur ?? row.worldEur); spy.push(row.sp500Eur);
    while (highs.length && highs[0]! <= index - V9_HIGH_SESSIONS) highs.shift();
    while (highs.length && ndx[highs.at(-1)!]! <= row.ndxCloseUsd) highs.pop();
    highs.push(index);
    if (index > 0) {
      const previous = rows[index - 1];
      returns.push([row.worldEur / previous.worldEur - 1, row.nasdaqEur / previous.nasdaqEur - 1, row.sp500Eur / previous.sp500Eur - 1]);
      if (returns.length > 63) returns.shift();
    }
    const monthEnd = isMonthEnd(row.session);
    if (monthEnd && returns.length === 63) covariance = sampleCovariance(returns, 252);
    if (warmup === 'STRICT' && index < 252) continue;
    if (warmup === 'STRICT' && covariance === null) throw new Error('STRICT requires a completed monthly covariance observation');
    const enoughTrend = ndx.length >= 200, enoughMomentum = world.length >= 127;
    snapshots.push({ session: row.session, isCompleteMonthEnd: monthEnd, ndxCloseUsd: row.ndxCloseUsd,
      ndxSma200Usd: enoughTrend ? sma(ndx, 200) : Number.NaN,
      coreSma200Eur: { WORLD: enoughTrend ? sma(worldTrend, 200) : Number.NaN, SP500: enoughTrend ? sma(spy, 200) : Number.NaN },
      // Pre-2001 trend uses scaled price, while momentum and portfolio returns use reconstructed NETR.
      coreCloseEur: { WORLD: row.worldTrendEur ?? row.worldEur, SP500: row.sp500Eur },
      // Frozen V9 uses World EUR itself for the gate, including before 2001.
      v9: {
        ndxHigh756Usd: ndx[highs[0]!]!,
        worldCloseEur: row.worldEur,
        worldSma200Eur: enoughTrend ? sma(world, 200) : Number.NaN,
        ratios126: enoughMomentum ? {
          WORLD: row.worldEur / rows[index - 126]!.worldEur,
          SP500: row.sp500Eur / rows[index - 126]!.sp500Eur,
          NASDAQ: row.nasdaqEur / rows[index - 126]!.nasdaqEur,
        } : null,
      },
      momentum126: { WORLD: enoughMomentum ? momentum(world, 126) : 0, SP500: enoughMomentum ? momentum(spy, 126) : 0 },
      covariance63Annualized: covariance, sourceRevision: `${row.sourceRevision}:${warmup}`, warmup });
  }
  return snapshots;
}
