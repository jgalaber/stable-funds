import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import type { MarketRow, WeightsBps } from '@stable-funds/contracts';
import { NASDAQ15_CONFIG, NASDAQ15_DCA100_CONFIG } from '@stable-funds/domain';
import { createSyntheticMarketRows } from '@stable-funds/fixtures';
import { parseNasdaq15Dataset } from '@stable-funds/infrastructure/market';
import { auditNasdaq15Parity, replayNasdaq15Research } from './nasdaq15.js';
import { replay } from './simulation.js';

const flat = (sessions = 12): MarketRow[] => createSyntheticMarketRows({ sessions, flat: true }).map((row, index) => ({
  ...row, synthetic: false, source: 'SYNTHETIC_N15_EXECUTION_ONLY', cashIndexEur: 100 + index,
}));
const target = (world: number, nasdaq: number, cash: number): WeightsBps => ({ WORLD: world, SP500: 0, NASDAQ: nasdaq, CASH: cash });

describe('N15 frozen execution accounting', () => {
  it('invests at most 75% of each 400 EUR contribution and buys 100 EUR of remunerated money', () => {
    const rows = flat();
    rows[1]!.monthlyFlowCents = 40000;
    const result = replay(rows, {
      strategy: 'V3_N15', execution: { additionalTransitSessions: 4, feeBps: 10 },
      config: NASDAQ15_CONFIG, warmup: 'RESEARCH_PERMISSIVE',
      frozenTargets: rows.map(row => ({ session: row.session, weights: target(8500, 1500, 0) })),
    });
    expect(result.contributionCount).toBe(1);
    expect(result.executions.filter(item => item.kind === 'BUY:CASH')).toHaveLength(1);
    expect(result.executions.find(item => item.kind === 'BUY:CASH')!.amountCents).toBe(9990);
    expect(result.executions.find(item => item.kind === 'BUY:CASH')!.costCents).toBe(10);
    const riskPurchases = result.executions.filter(item => item.kind === 'BUY:WORLD' || item.kind === 'BUY:NASDAQ');
    expect(riskPurchases.reduce((sum, item) => sum + item.amountCents + item.costCents, 0)).toBe(30000);
    expect(result.finalState.lastTarget).toEqual(target(8500, 1500, 0));
  });

  it('invests all 400 EUR according to target and never buys extra money-market cash', () => {
    const rows = flat();
    rows[1]!.monthlyFlowCents = 40000;
    const result = replay(rows, {
      strategy: 'V3_N15', execution: { additionalTransitSessions: 4, feeBps: 10 },
      config: NASDAQ15_DCA100_CONFIG, warmup: 'RESEARCH_PERMISSIVE',
      frozenTargets: rows.map(row => ({ session: row.session, weights: target(8500, 1500, 0) })),
    });
    expect(result.contributionCount).toBe(1);
    expect(result.executions.filter(item => item.kind === 'BUY:CASH')).toHaveLength(0);
    const purchases = result.executions.filter(item => item.kind === 'BUY:WORLD' || item.kind === 'BUY:NASDAQ');
    expect(purchases.reduce((sum, item) => sum + item.amountCents + item.costCents, 0)).toBe(40000);
    expect(purchases.find(item => item.kind === 'BUY:WORLD')!.amountCents).toBe(33966);
    expect(purchases.find(item => item.kind === 'BUY:NASDAQ')!.amountCents).toBe(5994);
    expect(result.finalState.lastTarget).toEqual(target(8500, 1500, 0));
  });

  it('does not replace a destination while a transfer is pending', () => {
    const rows = flat();
    const weights = rows.map((row, index) => ({ session: row.session, weights: index < 2 ? target(8500, 1500, 0) : index < 4 ? target(0, 10000, 0) : target(8500, 1500, 0) }));
    const result = replay(rows, {
      strategy: 'V3_N15', execution: { additionalTransitSessions: 4, feeBps: 10 },
      config: NASDAQ15_CONFIG, warmup: 'RESEARCH_PERMISSIVE', frozenTargets: weights,
    });
    expect(result.executions.some(item => item.kind === 'REPLACE_PENDING_PURCHASE')).toBe(false);
    expect(result.signals.filter(signal => signal.target.NASDAQ === 10000)).toHaveLength(1);
    const replacement = result.frames.find(frame => frame.session === rows[4]!.session)!;
    expect(replacement.computedTarget.NASDAQ).toBe(1500);
    expect(replacement.simulationState.pendingPurchases.length).toBeGreaterThan(0);
  });
});

describe('frozen N15 audit package (optional when data is present)', () => {
  it('has exact signal parity since 2001 and near reference execution', () => {
    if (!existsSync('data/n15-research.json')) return;
    const data = parseNasdaq15Dataset(JSON.parse(readFileSync('data/n15-research.json', 'utf8')));
    const result = replayNasdaq15Research(data);
    const parity = auditNasdaq15Parity(result, data.expectedTargets);
    expect(parity.comparableSessions).toBe(6496);
    expect(parity.mismatches).toEqual([]);
    expect(result.contributionCount).toBe(331);
    expect(Math.abs(result.metrics.annualizedTwr! - 0.11372554153724379)).toBeLessThan(0.001);
    expect(Math.abs(result.metrics.maxDrawdown! - -0.28341911522548613)).toBeLessThan(0.001);
  });
});
