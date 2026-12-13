import { ASSETS, V9_STRATEGY_ID, type StrategyState, type MarketSnapshot, type StrategyConfig, type Decision, type Stage, type WeightsBps } from '@stable-funds/contracts';
import { DEFAULT_CONFIG, validateConfig } from './config.js';
import { assertSession, validateWeights } from './money.js';
import { validateCovariance } from './indicators.js';

export function initialState(): StrategyState {
  return {
    athUsd: 0, correctionStage: 0, structuralLock: false, selectedCore: 'WORLD',
    coreGates: { WORLD: true, SP500: true }, covariance63: null, covarianceAsOf: null,
    lastTarget: null, lastProcessedSession: null,
  };
}

function positive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`Invalid ${label}`);
}

function validateState(state: StrategyState): void {
  if (!Number.isFinite(state.athUsd) || state.athUsd < 0 || ![0, 1, 2, 3].includes(state.correctionStage)) throw new RangeError('Invalid persistent state');
  if (!['WORLD', 'SP500'].includes(state.selectedCore) || typeof state.structuralLock !== 'boolean' || typeof state.coreGates.WORLD !== 'boolean' || typeof state.coreGates.SP500 !== 'boolean') throw new RangeError('Invalid core state');
  if (state.lastProcessedSession !== null) assertSession(state.lastProcessedSession);
  if (state.lastTarget !== null) validateWeights(state.lastTarget);
  if (state.covariance63 !== null) validateCovariance(state.covariance63);
  if (state.covarianceAsOf !== null) {
    assertSession(state.covarianceAsOf);
    if (state.lastProcessedSession !== null && state.covarianceAsOf > state.lastProcessedSession) throw new RangeError('Future frozen covariance');
  }
}

function validateSnapshot(snapshot: MarketSnapshot): void {
  assertSession(snapshot.session);
  positive(snapshot.ndxCloseUsd, 'NDX close');
  if (typeof snapshot.isCompleteMonthEnd !== 'boolean' || typeof snapshot.sourceRevision !== 'string' || snapshot.sourceRevision.trim() === '') throw new RangeError('Complete sourced snapshot required');
  if (snapshot.warmup !== undefined && snapshot.warmup !== 'STRICT' && snapshot.warmup !== 'RESEARCH_PERMISSIVE') throw new RangeError('Invalid warmup mode');
  const research = snapshot.warmup === 'RESEARCH_PERMISSIVE';
  if (!(research && Number.isNaN(snapshot.ndxSma200Usd))) positive(snapshot.ndxSma200Usd, 'NDX SMA');
  for (const core of ['WORLD', 'SP500'] as const) {
    positive(snapshot.coreCloseEur[core], `${core} close`);
    if (!(research && Number.isNaN(snapshot.coreSma200Eur[core]))) positive(snapshot.coreSma200Eur[core], `${core} SMA`);
    if (!Number.isFinite(snapshot.momentum126[core])) throw new RangeError('Invalid momentum');
  }
  if (snapshot.covariance63Annualized !== null) validateCovariance(snapshot.covariance63Annualized);
  else if (!research) throw new RangeError('Missing covariance in STRICT snapshot');
}

function targetFor(state: StrategyState, config: StrategyConfig): { target: WeightsBps; sigma: number; scaled: boolean; floorApplied: boolean } {
  const nasdaq = config.nasdaqBaseWeights[state.correctionStage] * 10000;
  const base = { WORLD: 0, SP500: 0, NASDAQ: nasdaq, CASH: 0 };
  if (state.coreGates[state.selectedCore]) base[state.selectedCore] = 10000 - nasdaq;
  // Cap after allocating the core. Released Nasdaq weight stays in cash.
  if (config.strategyId === V9_STRATEGY_ID && state.nasdaqWeak) base.NASDAQ = Math.min(5000, base.NASDAQ);
  const w = [base.WORLD / 10000, base.NASDAQ / 10000, base.SP500 / 10000];
  let variance = 0;
  if (state.covariance63 !== null) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) variance += w[i]! * state.covariance63[i]![j]! * w[j]!;
  }
  const sigma = Math.sqrt(Math.max(0, variance));
  if (!Number.isFinite(sigma)) throw new RangeError('Portfolio volatility overflow');
  const scaled = sigma > config.balancedVolatilityTrigger;
  if (state.structuralLock) return { target: { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 10000 }, sigma, scaled: false, floorApplied: false };
  if (scaled) {
    base.WORLD *= config.balancedRiskMultiplier;
    base.SP500 *= config.balancedRiskMultiplier;
    base.NASDAQ *= config.balancedRiskMultiplier;
  }
  let floorApplied = false;
  if (config.nasdaqFloorBps !== undefined) {
    const extra = Math.min(base[state.selectedCore], Math.max(0, config.nasdaqFloorBps - base.NASDAQ));
    base[state.selectedCore] -= extra;
    base.NASDAQ += extra;
    floorApplied = extra > 0;
  }
  base.CASH = 10000 - base.WORLD - base.SP500 - base.NASDAQ;
  validateWeights(base);
  return { target: base, sigma, scaled, floorApplied };
}

export function decide(previous: StrategyState, snapshot: MarketSnapshot, config: StrategyConfig = DEFAULT_CONFIG): Decision {
  validateConfig(config);
  validateState(previous);
  validateSnapshot(snapshot);
  if (previous.lastProcessedSession !== null && snapshot.session < previous.lastProcessedSession) throw new RangeError('Sessions must be processed chronologically');
  if (previous.lastProcessedSession === snapshot.session) {
    if (previous.lastTarget === null) throw new RangeError('Processed state has no target');
    return { state: previous, target: previous.lastTarget, estimatedVolatility: targetFor(previous, config).sigma, changed: false, reasonCodes: ['SESSION_ALREADY_PROCESSED'] };
  }
  const v9 = config.strategyId === V9_STRATEGY_ID;
  const inputs = v9 ? snapshot.v9 : undefined;
  if (v9 && !inputs) throw new RangeError('V9 requires rolling price history');
  if (inputs) {
    positive(inputs.ndxHigh756Usd, 'rolling high');
    if (inputs.ndxHigh756Usd < snapshot.ndxCloseUsd) throw new RangeError('Invalid V9 rolling high');
    positive(inputs.worldCloseEur, 'World EUR');
    if (Number.isFinite(snapshot.ndxSma200Usd)) positive(inputs.worldSma200Eur, 'World SMA');
    if (inputs.ratios126) {
      for (const asset of ['WORLD', 'SP500', 'NASDAQ'] as const) positive(inputs.ratios126[asset], 'relative strength');
    } else if (snapshot.warmup !== 'RESEARCH_PERMISSIVE') throw new RangeError('Missing V9 momentum');
  }
  const state: StrategyState = { ...previous, coreGates: { ...previous.coreGates } };
  const reasons: string[] = [];
  state.athUsd = inputs?.ndxHigh756Usd ?? Math.max(previous.athUsd, snapshot.ndxCloseUsd);
  const drawdown = 1 - snapshot.ndxCloseUsd / state.athUsd;
  if (v9 ? drawdown <= 1e-12 : snapshot.ndxCloseUsd >= previous.athUsd) {
    state.correctionStage = 0;
    if (previous.correctionStage !== 0) reasons.push(v9 ? 'ROLLING_HIGH_STAGE_RESET' : 'NEW_ATH_STAGE_RESET');
  } else {
    for (let stage = 1; stage <= 3; stage++) {
      const threshold = config.drawdownThresholds[stage - 1]!;
      if (v9 ? drawdown + 1e-12 >= threshold : snapshot.ndxCloseUsd <= state.athUsd * (1 - threshold)) state.correctionStage = Math.max(state.correctionStage, stage) as Stage;
    }
    if (state.correctionStage !== previous.correctionStage) reasons.push('CORRECTION_STAGE_INCREASED');
  }
  const crisis = v9 ? drawdown >= config.structuralDrawdown : snapshot.ndxCloseUsd <= state.athUsd * (1 - config.structuralDrawdown);
  if (crisis && snapshot.ndxCloseUsd < snapshot.ndxSma200Usd) {
    state.structuralLock = true;
  } else if (snapshot.isCompleteMonthEnd && snapshot.ndxCloseUsd >= snapshot.ndxSma200Usd) {
    state.structuralLock = false;
  }
  if (state.structuralLock !== previous.structuralLock) reasons.push(state.structuralLock ? 'STRUCTURAL_LOCK_ACTIVATED' : 'STRUCTURAL_LOCK_RELEASED');
  if (snapshot.isCompleteMonthEnd) {
    const strength = inputs?.ratios126 ?? snapshot.momentum126;
    const diff = strength.SP500 - strength.WORLD;
    // Absorb only subtraction roundoff, preserving the closed ±2pp hysteresis boundary.
    const roundoff = v9 ? 0 : Number.EPSILON * Math.max(1, Math.abs(snapshot.momentum126.SP500), Math.abs(snapshot.momentum126.WORLD));
    if ((config.corePolicy ?? 'AUTO') === 'AUTO') {
      if (diff - config.momentumSwitchMargin > roundoff) state.selectedCore = 'SP500';
      else if (-diff - config.momentumSwitchMargin > roundoff) state.selectedCore = 'WORLD';
      if (state.selectedCore !== previous.selectedCore) reasons.push('CORE_MOMENTUM_SWITCH');
    }
    if (inputs?.ratios126) {
      state.nasdaqWeak = inputs.ratios126.NASDAQ - inputs.ratios126[state.selectedCore] < -config.momentumSwitchMargin;
    }
    const gates = { ...state.coreGates };
    for (const core of ['WORLD', 'SP500'] as const) {
      const world = core === 'WORLD' ? inputs : undefined;
      const average = world?.worldSma200Eur ?? snapshot.coreSma200Eur[core];
      if (Number.isFinite(average)) gates[core] = (world?.worldCloseEur ?? snapshot.coreCloseEur[core]) > average;
    }
    if (gates.WORLD !== previous.coreGates.WORLD || gates.SP500 !== previous.coreGates.SP500) reasons.push('CORE_TREND_GATE_CHANGED');
    state.coreGates = gates;
    if (snapshot.covariance63Annualized !== null) {
      state.covariance63 = snapshot.covariance63Annualized.map(row => [...row]);
      state.covarianceAsOf = snapshot.session;
    }
  }
  if (config.corePolicy === 'WORLD' || config.corePolicy === 'SP500') {
    state.selectedCore = config.corePolicy;
    if (state.selectedCore !== previous.selectedCore) reasons.push('FIXED_CORE_POLICY');
  }
  if (state.covariance63 === null && snapshot.warmup !== 'RESEARCH_PERMISSIVE') throw new RangeError('Initialize frozen covariance from a prior complete month-end');
  const { target, sigma, scaled, floorApplied } = targetFor(state, config);
  if (scaled) reasons.push('VOLATILITY_RISK_REDUCTION');
  if (v9 && state.nasdaqWeak && state.correctionStage >= 2) reasons.push('NASDAQ_RELATIVE_GUARD');
  if (floorApplied) reasons.push(v9 ? 'NASDAQ_50_FROM_AVAILABLE_CORE' : 'NASDAQ_15_FROM_AVAILABLE_CORE');
  if (!state.coreGates[state.selectedCore]) reasons.push('SELECTED_CORE_BLOCKED');
  if (state.structuralLock) reasons.push('STRUCTURAL_LOCK');
  const changed = previous.lastTarget === null || ASSETS.some(asset => previous.lastTarget![asset] !== target[asset]);
  if (previous.lastTarget === null) reasons.push('INITIAL_TARGET');
  state.lastTarget = target;
  state.lastProcessedSession = snapshot.session;
  return { state, target, estimatedVolatility: sigma, reasonCodes: reasons, changed };
}
