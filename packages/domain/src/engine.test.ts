import { describe, expect, it } from 'vitest';
import type { MarketSnapshot, StrategyState } from '@stable-funds/contracts';
import { decide, initialState, DEFAULT_CONFIG, validateConfig } from './index.js';

// SYNTHETIC fixtures: numerical scenarios only, not historical market observations.
const covariance = (sigma: number) => Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => sigma * sigma));
function state(overrides: Partial<StrategyState> = {}): StrategyState {
  return { ...initialState(), athUsd: 100, covariance63: covariance(0.15), covarianceAsOf: '2025-12-31', lastProcessedSession: '2025-12-31', ...overrides };
}
function snapshot(overrides: Partial<MarketSnapshot> = {}): MarketSnapshot {
  return {
    session: '2026-01-30', isCompleteMonthEnd: true, ndxCloseUsd: 100, ndxSma200Usd: 90,
    coreCloseEur: { WORLD: 110, SP500: 110 }, coreSma200Eur: { WORLD: 100, SP500: 100 },
    momentum126: { WORLD: 0.1, SP500: 0.1 }, covariance63Annualized: covariance(0.15),
    sourceRevision: 'SYNTHETIC-engine-v1', warmup: 'STRICT', ...overrides,
  };
}

describe('frozen strategy configuration', () => {
  it('only allows safe cent capital and contribution changes, and freezes nested parameters', () => {
    const config = validateConfig({ ...DEFAULT_CONFIG, initialCapitalCents: 0, monthlyContributionCents: 100000 });
    expect(config.monthlyContributionCents).toBe(100000);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.drawdownThresholds)).toBe(true);
    expect(Object.isFrozen(config.stressAdditionalTransitSessions)).toBe(true);
    for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => validateConfig({ ...DEFAULT_CONFIG, initialCapitalCents: invalid })).toThrow();
    }
    expect(() => validateConfig({ ...DEFAULT_CONFIG, balancedVolatilityTrigger: 0.21 } as unknown as typeof DEFAULT_CONFIG)).toThrow('Frozen');
    expect(() => validateConfig({ ...DEFAULT_CONFIG, brokerEnabled: true } as typeof DEFAULT_CONFIG)).toThrow('Unknown');
  });
});

describe('V3 balanced section 10 and 15.7', () => {
  it('normal market produces 100% allowed World, not a permanent 25% cash reserve', () => {
    expect(decide(state(), snapshot()).target).toEqual({ WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 });
  });
  it.each([
    [85.01, 0, 10000, 0, 0], [85, 1, 3750, 3750, 2500],
    [80, 2, 1875, 5625, 2500], [75, 3, 0, 7500, 2500], [74, 3, 0, 7500, 2500],
  ])('drawdown exact boundaries at close %s', (close, stage, world, nasdaq, cash) => {
    const result = decide(state(), snapshot({ ndxCloseUsd: close, covariance63Annualized: covariance(0.22) }));
    expect(result.state.correctionStage).toBe(stage);
    // Normal market is also scaled when sigma exceeds 20%.
    expect(result.target).toEqual({ WORLD: stage === 0 ? 7500 : world, SP500: 0, NASDAQ: nasdaq, CASH: stage === 0 ? 2500 : cash });
  });
  it('jumps directly to stage3 and retains stage through partial recovery', () => {
    const crash = decide(state(), snapshot({ ndxCloseUsd: 74 }));
    expect(crash.state.correctionStage).toBe(3);
    const recovery = decide(crash.state, snapshot({ session: '2026-02-02', isCompleteMonthEnd: false, ndxCloseUsd: 90 }));
    expect(recovery.state.correctionStage).toBe(3);
    expect(recovery.target.NASDAQ).toBe(10000);
    const ath = decide(recovery.state, snapshot({ session: '2026-02-03', isCompleteMonthEnd: false, ndxCloseUsd: 100 }));
    expect(ath.state.correctionStage).toBe(0);
  });
  it('stage2 selected SP500 uses 18.75/56.25/25 when sigma22%', () => {
    const result = decide(state(), snapshot({ ndxCloseUsd: 80, momentum126: { WORLD: 0, SP500: 0.025 }, covariance63Annualized: covariance(0.22) }));
    expect(result.target).toEqual({ WORLD: 0, SP500: 1875, NASDAQ: 5625, CASH: 2500 });
  });
  it('blocked core is not replaced or redistributed; sigma is computed after removing it', () => {
    const result = decide(state(), snapshot({ ndxCloseUsd: 80, coreCloseEur: { WORLD: 100, SP500: 110 }, covariance63Annualized: covariance(0.2) }));
    expect(result.estimatedVolatility).toBeCloseTo(0.15);
    expect(result.target).toEqual({ WORLD: 0, SP500: 0, NASDAQ: 7500, CASH: 2500 });
  });
  it('structural defense has priority and can only release at a complete month-end with close>=SMA', () => {
    const locked = decide(state(), snapshot({ ndxCloseUsd: 65, ndxSma200Usd: 80 }));
    expect(locked.state.structuralLock).toBe(true);
    expect(locked.target.CASH).toBe(10000);
    const middle = decide(locked.state, snapshot({ session: '2026-02-02', isCompleteMonthEnd: false, ndxCloseUsd: 90, ndxSma200Usd: 85 }));
    expect(middle.state.structuralLock).toBe(true);
    const ath = decide(middle.state, snapshot({ session: '2026-02-03', isCompleteMonthEnd: false, ndxCloseUsd: 100, ndxSma200Usd: 85 }));
    expect(ath.state.correctionStage).toBe(0);
    expect(ath.state.structuralLock).toBe(true);
    const released = decide(ath.state, snapshot({ session: '2026-02-27', ndxCloseUsd: 90, ndxSma200Usd: 90 }));
    expect(released.state.structuralLock).toBe(false);
    expect(released.target.WORLD).toBe(10000);
  });
  it('does not structurally lock at SMA equality or 34.99% drawdown', () => {
    expect(decide(state(), snapshot({ ndxCloseUsd: 65, ndxSma200Usd: 65 })).state.structuralLock).toBe(false);
    expect(decide(state(), snapshot({ ndxCloseUsd: 65.01, ndxSma200Usd: 80 })).state.structuralLock).toBe(false);
  });
  it.each([-0.02, 0, 0.015, 0.02])('momentum closed hysteresis margin %s retains current core', difference => {
    for (const core of ['WORLD', 'SP500'] as const) {
      expect(decide(state({ selectedCore: core }), snapshot({ momentum126: { WORLD: 0.08, SP500: 0.08 + difference } })).state.selectedCore).toBe(core);
    }
  });
  it('updates momentum and core permissions only at month-end and uses strict > for gates', () => {
    const input = snapshot({ isCompleteMonthEnd: false, momentum126: { WORLD: 0, SP500: 0.025 }, coreCloseEur: { WORLD: 100, SP500: 100 } });
    expect(decide(state(), input).state.selectedCore).toBe('WORLD');
    expect(decide(state(), input).state.coreGates.WORLD).toBe(true);
    const switched = decide(state(), { ...input, isCompleteMonthEnd: true });
    expect(switched.state.selectedCore).toBe('SP500');
    expect(switched.target.CASH).toBe(10000);
    const back = decide(switched.state, snapshot({ session: '2026-02-27', momentum126: { WORLD: 0.025, SP500: 0 } }));
    expect(back.state.selectedCore).toBe('WORLD');
  });
  it('sigma exactly20% does not reduce risk, greater20% does', () => {
    expect(decide(state(), snapshot({ covariance63Annualized: covariance(0.2) })).target.WORLD).toBe(10000);
    expect(decide(state(), snapshot({ covariance63Annualized: covariance(0.200001) })).target.WORLD).toBe(7500);
  });
  it('freezes covariance within month but recalculates sigma with changed base weights', () => {
    const diagonal = [[0.01, 0, 0], [0, 0.16, 0], [0, 0, 0.01]];
    const first = decide(state(), snapshot({ covariance63Annualized: diagonal }));
    const next = decide(first.state, snapshot({ session: '2026-02-02', isCompleteMonthEnd: false, ndxCloseUsd: 80, covariance63Annualized: covariance(0.01) }));
    expect(next.state.covariance63).toEqual(diagonal);
    expect(next.state.covarianceAsOf).toBe('2026-01-30');
    expect(next.estimatedVolatility).toBeCloseTo(Math.sqrt(0.25 ** 2 * 0.01 + 0.75 ** 2 * 0.16));
    expect(next.target).toEqual({ WORLD: 1875, SP500: 0, NASDAQ: 5625, CASH: 2500 });
  });
  it('no signal for unchanged objective, duplicate session returns same persistent state', () => {
    const first = decide(state(), snapshot());
    const next = decide(first.state, snapshot({ session: '2026-02-02', isCompleteMonthEnd: false, ndxCloseUsd: 99 }));
    expect(next.changed).toBe(false);
    const duplicate = decide(next.state, snapshot({ session: '2026-02-02', isCompleteMonthEnd: false }));
    expect(duplicate.changed).toBe(false);
    expect(duplicate.state).toBe(next.state);
    expect(() => decide(next.state, snapshot())).toThrow('chronologically');
  });
  it('invalid data rejects without mutation; no I/O or real order side effect exists', () => {
    const previous = state();
    const before = JSON.stringify(previous);
    for (const invalid of [snapshot({ ndxCloseUsd: NaN }), snapshot({ sourceRevision: '' }), snapshot({ ndxSma200Usd: Infinity }), snapshot({ covariance63Annualized: null }), snapshot({ session: '2026-02-30' })]) {
      expect(() => decide(previous, invalid)).toThrow();
      expect(JSON.stringify(previous)).toBe(before);
    }
  });
  it('research warmup explicitly permits unavailable indicators; strict initialization requires frozen covariance', () => {
    const research = snapshot({ warmup: 'RESEARCH_PERMISSIVE', ndxSma200Usd: NaN, coreSma200Eur: { WORLD: NaN, SP500: NaN }, covariance63Annualized: null });
    const result = decide(initialState(), research);
    expect(result.target.WORLD).toBe(10000);
    expect(result.estimatedVolatility).toBe(0);
    expect(result.state.coreGates).toEqual({ WORLD: true, SP500: true });
    expect(() => decide(initialState(), { ...research, warmup: 'STRICT' })).toThrow();
    expect(() => decide(initialState(), snapshot({ isCompleteMonthEnd: false }))).toThrow('prior complete month-end');
  });
  it('serialization and restart preserve deterministic state and decisions', () => {
    const first = decide(state(), snapshot({ ndxCloseUsd: 80 }));
    const next = snapshot({ session: '2026-02-02', isCompleteMonthEnd: false, ndxCloseUsd: 90 });
    expect(decide(JSON.parse(JSON.stringify(first.state)) as StrategyState, next)).toEqual(decide(first.state, next));
  });
});

describe('versioned fixed-core variants, same V3 defenses', () => {
  const fixed = (corePolicy: 'WORLD' | 'SP500') => validateConfig({...DEFAULT_CONFIG,corePolicy,strategyId:'V3_BALANCED_DCA_SIMPLE_75_FIXED_CORE',strategyVersion:'3.1'});
  it('AUTO is canonical legacy config and unchanged monthly selection', () => {
    expect(validateConfig({...DEFAULT_CONFIG,corePolicy:'AUTO'})).toEqual(DEFAULT_CONFIG);
    const input = snapshot({momentum126:{WORLD:0,SP500:0.03}});
    expect(decide(state(),input,validateConfig({...DEFAULT_CONFIG,corePolicy:'AUTO'}))).toEqual(decide(state(),input));
    expect(() => validateConfig({...DEFAULT_CONFIG,corePolicy:'SP500'})).toThrow('explicit strategy version');
  });
  it.each(['WORLD','SP500'] as const)('fixes %s without momentum override and preserves stage, volatility, gates and structural lock', core => {
    const config = fixed(core);
    const normal = decide(state(),snapshot({momentum126:{WORLD:core === 'WORLD' ? 0 : 0.1,SP500:core === 'WORLD' ? 0.1 : 0}}),config);
    expect(normal.state.selectedCore).toBe(core);
    expect(normal.target[core]).toBe(10000);
    const correction = decide(state(),snapshot({ndxCloseUsd:80,covariance63Annualized:covariance(0.22)}),config);
    expect(correction.target[core]).toBe(1875);
    expect(correction.target.NASDAQ).toBe(5625);
    expect(correction.target.CASH).toBe(2500);
    const gate = decide(state(),snapshot({ndxCloseUsd:85,coreCloseEur:{WORLD:90,SP500:90}}),config);
    expect(gate.target[core]).toBe(0);
    expect(gate.target.NASDAQ).toBe(5000);
    expect(gate.target.CASH).toBe(5000);
    expect(decide(state(),snapshot({ndxCloseUsd:60,ndxSma200Usd:80}),config).target).toEqual({WORLD:0,SP500:0,NASDAQ:0,CASH:10000});
    expect(config.strategyVersion).toBe('3.1');
  });
  it('a fixed-core switch is effective at the next evaluated session, not only month end', () => {
    const prior = decide(state(),snapshot(),fixed('WORLD'));
    const next = decide(prior.state,snapshot({session:'2026-02-02',isCompleteMonthEnd:false}),fixed('SP500'));
    expect(next.changed).toBe(true);
    expect(next.target.SP500).toBe(10000);
    expect(prior.target.WORLD).toBe(10000);
  });
});
