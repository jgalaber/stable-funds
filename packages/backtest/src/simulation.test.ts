import { describe, expect, it } from 'vitest';
import type { MarketRow, StrategyConfig } from '@stable-funds/contracts';
import { calculateMetrics, DEFAULT_CONFIG, NASDAQ15_CONFIG, initialState } from '@stable-funds/domain';
import { createSyntheticMarketRows } from '@stable-funds/fixtures';
import { isCompleteMonthEnd } from '@stable-funds/infrastructure/market';
import { auditReferences, COMPARISON_STRATEGIES, compareStrategies, configHash, EXECUTION_MODELS, exportBacktestCsv, exportBacktestJson, exportComparisonCsv, exportExecutionsCsv, replay, type ReplayOptions } from './index.js';

const options: ReplayOptions = { strategy: 'V3_SIMPLE_75', execution: EXECUTION_MODELS.IDEAL, config: DEFAULT_CONFIG, warmup: 'RESEARCH_PERMISSIVE' };
const noFlows: StrategyConfig = { ...DEFAULT_CONFIG, monthlyContributionCents: 0 };

function correctionRows(sessions = 45): MarketRow[] {
  return createSyntheticMarketRows({ sessions, flat: true }).map((row, i) => ({ ...row, ndxCloseUsd: i >= 5 ? 84 : 100 }));
}

describe('fixed-core replay metadata and prospective schedules', () => {
  const fixed: StrategyConfig = {...DEFAULT_CONFIG,corePolicy:'SP500',strategyId:'V3_BALANCED_DCA_SIMPLE_75_FIXED_CORE',strategyVersion:'3.1'};
  it('keeps AUTO hashes and decisions equal to the legacy reference', () => {
    const rows = createSyntheticMarketRows({sessions:70});
    expect(configHash({...DEFAULT_CONFIG,corePolicy:'AUTO'})).toBe(configHash(DEFAULT_CONFIG));
    expect(replay(rows,{...options,config:{...DEFAULT_CONFIG,corePolicy:'AUTO'}}).nav).toEqual(replay(rows,options).nav);
    expect(configHash(fixed)).not.toBe(configHash(DEFAULT_CONFIG));
  });
  it('changes fixed core prospectively without changing prior NAV or old configuration metadata', () => {
    const rows = createSyntheticMarketRows({sessions:70,flat:true});
    const legacy = replay(rows,options);
    const session = rows[35]!.session;
    const changed = replay(rows,{...options,configSchedule:[{effectiveSession:session,config:fixed}]});
    expect(changed.nav.slice(0,35)).toEqual(legacy.nav.slice(0,35));
    expect(changed.frames[34]!.configHash).toBe(configHash(DEFAULT_CONFIG));
    expect(changed.frames[35]!.configHash).toBe(configHash(fixed));
    expect(changed.frames[35]!.decision.state.selectedCore).toBe('SP500');
    expect(changed.nav[35]!.positions.SP500).toBe(0);
    expect(changed.nav[36]!.positions.SP500).toBeGreaterThan(0);
    expect(changed.configuration).toEqual(DEFAULT_CONFIG);
    expect(changed.configSchedule?.[0]?.config.strategyVersion).toBe('3.1');
  });
});
describe('deterministic replay uses the shared decision and accounting engine', () => {
  it('executes a signal only at t+1, never its signal close', () => {
    const rows = correctionRows();
    const result = replay(rows, { ...options, config: noFlows });
    const signal = result.signals.find(item => item.session === rows[5]!.session)!;
    expect(signal.target.NASDAQ).toBe(5000);
    expect(result.nav[5]!.positions.NASDAQ).toBe(0);
    expect(result.nav[6]!.positions.NASDAQ).toBe(250000);
    const trades = result.executions.filter(item => item.signalSession === signal.session);
    expect(trades.every(item => item.session === rows[6]!.session)).toBe(true);
  });

  it('does not rebalance normal market drift', () => {
    const rows = correctionRows().map((row, i) => ({ ...row, nasdaqEur: i > 6 ? 100 + (i - 6) : 100 }));
    const result = replay(rows, { ...options, config: noFlows });
    expect(result.nav.at(-1)!.positions.NASDAQ).toBeGreaterThan(result.nav.at(-1)!.positions.WORLD);
    expect(result.executions.filter(item => item.kind === 'REBALANCE').length).toBe(2);
    expect(result.executions.filter(item => item.kind.startsWith('SELL:')).length).toBe(1);
  });

  it.each([['WORLD_BH', 'WORLD'], ['SP500_BH', 'SP500'], ['NASDAQ_BH', 'NASDAQ']] as const)('opens %s fully in its benchmark asset under N15 configuration', (strategy, asset) => {
    const result = replay(createSyntheticMarketRows({ sessions: 45 }), { ...options, strategy, config: NASDAQ15_CONFIG });
    expect(result.nav[0]!.positions[asset]).toBe(500000);
    expect(result.nav[0]!.positions.CASH).toBe(0);
    expect(result.simulationState.target[asset]).toBe(10000);
    expect(result.metrics.finalEquityCents).not.toBe(result.metrics.contributedCents);
  });

  it('does not replace the 50/50 control opening with the N15 target', () => {
    const result = replay(createSyntheticMarketRows({ sessions: 45 }), { ...options, strategy: 'CONTROL_50_50', config: NASDAQ15_CONFIG });
    expect(result.nav[0]!.positions).toMatchObject({ WORLD: 250000, NASDAQ: 250000, CASH: 0 });
  });

  it('constant prices and external flows preserve NAV/TWR and sum capital exactly', () => {
    const rows = createSyntheticMarketRows({ sessions: 350, flat: true });
    const result = replay(rows, options);
    const months = new Set(rows.map(row => row.session.slice(0, 7))).size - 1;
    expect(result.contributionCount).toBe(months);
    expect(result.metrics.contributedCents).toBe(500000 + months * 15000);
    expect(result.metrics.finalEquityCents).toBe(result.metrics.contributedCents);
    expect(result.metrics.twr).toBe(0);
    expect(result.nav.every(point => point.nav === 1)).toBe(true);
    expect(result.metrics).toEqual(calculateMetrics(result.nav));
    expect(result.nav[0]!.externalFlowCents).toBe(0);
  });

  it('uses the 75/25 rule only on new monthly cash', () => {
    const rows = createSyntheticMarketRows({ sessions: 45, flat: true });
    const result = replay(rows, options);
    const flow = result.nav.find(point => point.externalFlowCents > 0)!;
    expect(flow.positions.WORLD).toBe(511250);
    expect(flow.positions.CASH).toBe(3750);
    expect(result.nav[0]!.positions.WORLD).toBe(500000);
    const smart = replay(rows, { ...options, strategy: 'V3_SMART' });
    expect(smart.nav.find(point => point.externalFlowCents > 0)!.positions.WORLD).toBe(515000);
  });

  it('combines a monthly flow with execution of the previous close signal once', () => {
    const rows = createSyntheticMarketRows({ sessions: 45, flat: true });
    const flowIndex = rows.findIndex(row => row.session.slice(0, 7) !== rows[0]!.session.slice(0, 7));
    const corrected = rows.map((row, i) => ({ ...row, ndxCloseUsd: i >= flowIndex - 1 ? 84 : 100 }));
    const result = replay(corrected, options);
    const point = result.nav[flowIndex]!;
    expect(point.externalFlowCents).toBe(15000);
    expect(point.positions.WORLD).toBe(257500);
    expect(point.positions.NASDAQ).toBe(257500);
    expect(point.positions.CASH).toBe(0);
    expect(result.executions.filter(item => item.session === point.session && item.kind === 'CONTRIBUTION')).toHaveLength(1);
    expect(result.executions.filter(item => item.session === point.session && item.kind === 'REBALANCE')).toHaveLength(1);
    expect(result.executions.filter(item => item.session === point.session && item.kind.startsWith('BUY:') && item.signalSession === null)).toHaveLength(0);
  });

  it('holds a coincident new-signal flow for the single t+1 rebalance', () => {
    const rows = createSyntheticMarketRows({ sessions: 45, flat: true });
    const flowIndex = rows.findIndex(row => row.session.slice(0, 7) !== rows[0]!.session.slice(0, 7));
    const corrected = rows.map((row, i) => ({ ...row, ndxCloseUsd: i >= flowIndex ? 84 : 100 }));
    const result = replay(corrected, options);
    expect(result.nav[flowIndex]!.positions.CASH).toBe(15000);
    expect(result.nav[flowIndex]!.positions.NASDAQ).toBe(0);
    expect(result.nav[flowIndex + 1]!.positions.CASH).toBe(0);
    expect(result.nav[flowIndex + 1]!.positions.NASDAQ).toBe(257500);
  });

  it.each([80, 120])('recalculates deferred smart deficits after prices move to %i, retaining only the original flow ceiling', worldPrice => {
    const rows = createSyntheticMarketRows({ sessions: 45, flat: true });
    const flowIndex = rows.findIndex(row => row.session.slice(0, 7) !== rows[0]!.session.slice(0, 7));
    const moved = rows.map((row, i) => ({ ...row, worldEur: i > flowIndex ? worldPrice : 100 }));
    const result = replay(moved, {
      ...options, strategy: 'V3_SMART', execution: EXECUTION_MODELS.TRANSIT_4,
      end: rows[flowIndex + 4]!.session,
      initialState: {
        ...initialState(), athUsd: 100, lastProcessedSession: '2017-12-29',
        covarianceAsOf: '2017-12-29', covariance63: [[0.09, 0, 0], [0, 0.09, 0], [0, 0, 0.09]],
        lastTarget: { WORLD: 7500, SP500: 0, NASDAQ: 0, CASH: 2500 },
      },
    });
    const settled = result.nav.at(-1)!;
    const buys = result.executions.filter(item => item.kind === 'BUY:WORLD');
    expect(settled.transitCents).toBe(0);
    if (worldPrice === 120) {
      // Receipt-day deficit was 112.50 EUR, but a rising position leaves no deficit.
      expect(buys).toHaveLength(0);
      expect(settled.positions.WORLD).toBe(450000);
      expect(settled.positions.CASH).toBe(140000);
    } else {
      // Falling risk permits the whole 150 EUR, not the stale 112.50 EUR budget.
      expect(buys).toHaveLength(1);
      expect(buys[0]!.amountCents + buys[0]!.costCents).toBe(15000);
      expect(buys[0]!.session).toBe(rows[flowIndex + 4]!.session);
      expect(settled.positions.WORLD).toBe(300000 + buys[0]!.amountCents);
    }
    expect(settled.equityCents).toBe(500000 + (worldPrice - 100) * 3750 + 15000 - result.totalCostsCents);
  });

  it.each([2, 4, 7] as const)('settles after %i additional sessions and charges 10bps only on traded risk principal', g => {
    const rows = correctionRows();
    const result = replay(rows, { ...options, config: noFlows, execution: { additionalTransitSessions: g, feeBps: 10 } });
    const signalSession = rows[5]!.session;
    const sale = result.executions.find(item => item.signalSession === signalSession && item.kind === 'SELL:WORLD')!;
    const buy = result.executions.find(item => item.signalSession === signalSession && item.kind === 'BUY:NASDAQ')!;
    expect(sale.session).toBe(rows[6]!.session);
    expect(buy.session).toBe(rows[6 + g]!.session);
    expect(result.nav[6]!.transitCents).toBe(sale.amountCents - sale.costCents);
    expect(result.nav[6 + g - 1]!.positions.NASDAQ).toBe(0);
    for (const trade of result.executions.filter(item => item.kind.startsWith('SELL:') || item.kind.startsWith('BUY:'))) {
      expect(trade.costCents).toBe(Math.round(trade.amountCents * 0.001));
    }
    expect(result.metrics.finalEquityCents).toBe(500000 - result.totalCostsCents);
    for (const point of result.nav) expect(Object.values(point.positions).reduce((a, b) => a + b, 0) + point.transitCents).toBe(point.equityCents);
  });

  it('replaces pending purchases, never sold units or settlement principal twice', () => {
    const rows = correctionRows().map((row, i) => ({ ...row, ndxCloseUsd: i >= 7 ? 79 : row.ndxCloseUsd }));
    const result = replay(rows, { ...options, config: noFlows, execution: EXECUTION_MODELS.TRANSIT_4 });
    const buys = result.executions.filter(item => item.kind === 'BUY:NASDAQ');
    expect(buys).toHaveLength(1);
    expect(buys[0]!.session).toBe(rows[12]!.session);
    expect(buys[0]!.signalSession).toBe(rows[7]!.session);
    expect(result.executions.some(item => item.kind === 'REPLACE_PENDING_PURCHASE' && item.session === rows[7]!.session)).toBe(true);
    expect(result.frames[7]!.simulationState.transitCents).toBeGreaterThan(0);
    expect(result.frames[7]!.simulationState.pendingSignal!.target.NASDAQ).toBe(7500);
    for (const point of result.nav) expect(point.equityCents).toBe(500000 - result.executions.filter(item => item.session <= point.session).reduce((total, item) => total + item.costCents, 0));
  });

  it('preserves historical signal state before a subwindow, resetting only capital and flows', () => {
    const rows = createSyntheticMarketRows();
    const full = replay(rows, options);
    const start = rows[350]!.session;
    const sub = replay(rows, { ...options, start });
    expect(sub.frames[0]!.decision.state).toEqual(full.frames[350]!.decision.state);
    expect(sub.finalState).toEqual(full.finalState);
    expect(sub.nav[0]!.equityCents).toBe(500000);
    expect(sub.nav[0]!.externalFlowCents).toBe(0);
    expect(sub.frames[0]!.decision.state.structuralLock).toBe(true);
  });

  it('initializes STRICT mid-month with prior complete monthly covariance, gates and ATH', () => {
    const rows = createSyntheticMarketRows({ sessions: 400 });
    const start = rows[300]!.session;
    expect(isCompleteMonthEnd(start, `${rows.at(-1)!.session}T23:59:59.999Z`)).toBe(false);
    const full = replay(rows, options);
    const strict = replay(rows, { ...options, warmup: 'STRICT', start });
    expect(strict.frames[0]!.decision.state).toEqual(full.frames[300]!.decision.state);
    expect(strict.frames[0]!.decision.state.covarianceAsOf! < start).toBe(true);
    expect(strict.frames[0]!.decision.state.covariance63).not.toBeNull();
    expect(strict.frames[0]!.decision.state.athUsd).toBeGreaterThan(rows[300]!.ndxCloseUsd);
  });

  it('runs the frozen comparator matrix with identical dates/flows, excluding V3_NO_FLOWS', () => {
    const rows = createSyntheticMarketRows({ sessions: 300 });
    const results = compareStrategies(rows, { execution: EXECUTION_MODELS.IDEAL, config: DEFAULT_CONFIG, warmup: 'RESEARCH_PERMISSIVE' });
    expect(results.map(result => result.strategy)).toEqual(COMPARISON_STRATEGIES);
    for (const result of results) {
      expect(result.nav.map(point => point.session)).toEqual(results[0]!.nav.map(point => point.session));
      if (result.strategy === 'V3_NO_FLOWS') expect(result.contributionCount).toBe(0);
      else expect(result.nav.map(point => point.externalFlowCents)).toEqual(results[0]!.nav.map(point => point.externalFlowCents));
    }
    const bh = results.find(result => result.strategy === 'NASDAQ_BH')!;
    expect(bh.signalCount).toBe(0);
    expect(bh.executions.every(item => item.kind === 'CONTRIBUTION' || item.kind === 'BUY:NASDAQ')).toBe(true);
  });

  it('rebalances 50/50 only on gate changes and the annual December signal', () => {
    const rows = createSyntheticMarketRows({ sessions: 300 }).map((row, i) => ({ ...row, worldEur: 100 + i, nasdaqEur: 100 + i }));
    const result = replay(rows, { ...options, strategy: 'CONTROL_50_50', config: noFlows });
    expect(result.signals).toHaveLength(1);
    expect(result.signals[0]!.session.slice(5, 7)).toBe('12');
    expect(result.signals[0]!.reasonCodes).toEqual(['CONTROL_ANNUAL_REBALANCE']);
    const execution = result.executions.find(item => item.kind === 'REBALANCE')!;
    expect(execution.session > result.signals[0]!.session).toBe(true);
    expect(execution.session.slice(5, 7)).toBe('01');
  });

  it('retains per-session contribution configuration rather than applying today retroactively', () => {
    const rows = createSyntheticMarketRows({ sessions: 70, flat: true });
    const changedAt = rows.find(row => row.session.slice(0, 7) === '2018-03')!.session;
    const updated = { ...DEFAULT_CONFIG, monthlyContributionCents: 20000 };
    const result = replay(rows, { ...options, configSchedule: [{ effectiveSession: changedAt, config: updated }] });
    expect(result.nav.find(point => point.session.startsWith('2018-02') && point.externalFlowCents > 0)!.externalFlowCents).toBe(15000);
    expect(result.nav.find(point => point.session === changedAt)!.externalFlowCents).toBe(20000);
    expect(result.frames.find(frame => frame.session === changedAt)!.configHash).toBe(configHash(updated));
  });

  it('restarts/replays deterministically including units, pending execution and exports', () => {
    const rows = createSyntheticMarketRows({ sessions: 330 });
    const first = replay(rows, { ...options, execution: EXECUTION_MODELS.TRANSIT_4 });
    const second = replay(rows, { ...options, execution: EXECUTION_MODELS.TRANSIT_4 });
    expect(second).toEqual(first);
    expect(exportBacktestJson(second)).toBe(exportBacktestJson(first));
    expect(configHash({ ...DEFAULT_CONFIG })).toBe(configHash(DEFAULT_CONFIG));
    expect(first.simulationState.units.WORLD).toBeTypeOf('string');
  });

  it('exports labeled CSV/JSON and honest non-comparable historical audit', () => {
    const result = replay(createSyntheticMarketRows({ sessions: 45, flat: true }), options);
    expect(exportBacktestCsv(result)).toContain('strategy,synthetic,config_hash');
    expect(exportBacktestCsv(result)).toContain('V3_SIMPLE_75,true,');
    expect(exportExecutionsCsv(result)).toContain('signal_session,kind,amount_cents,cost_cents');
    expect(exportComparisonCsv([result])).toContain('annualized_twr,xirr');
    const json = JSON.parse(exportBacktestJson(result));
    expect(json.mode).toBe('PAPER_SIMULATION');
    const audit = auditReferences(result);
    expect(audit.comparable).toBe(false);
    expect(audit.checks.every(check => check.status === 'NOT_COMPARABLE')).toBe(true);
    expect(audit.checks.find(check => check.name === 'commonSessions')!.expected).toBe(6981);
    expect(audit.checks.find(check => check.name === 'contributionCount')!.expected).toBe(333);
    expect(audit.checks.find(check => check.name === 'contributedCents')!.expected).toBe(5495000);
    expect(audit.checks.find(check => check.name === 'finalEquityCents')!.expected).toBe(55252100);
  });

  it('rejects duplicate sessions and non-frozen execution assumptions', () => {
    const rows = correctionRows();
    expect(() => replay([rows[0]!, rows[0]!], options)).toThrow(/unique/);
    expect(() => replay(rows, { ...options, execution: { additionalTransitSessions: 4, feeBps: 9 } })).toThrow(/frozen/);
    expect(() => replay(rows, { ...options, warmup: 'STRICT' })).toThrow(/252/);
  });
});
