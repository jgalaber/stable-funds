export { DEFAULT_CONFIG, NASDAQ15_CONFIG, createStrategyConfig, isNasdaq15Config, validateConfig } from './config.js';
export { initialState, decide } from './engine.js';
export { allocateCents, validateWeights, calculateContribution, calculateSmartContribution, buildTransferPlan } from './money.js';
export { sma, momentum, sampleCovariance } from './indicators.js';
export { calculateMetrics } from './metrics.js';
export { buildGuidance, type GuidanceFacts } from './guidance.js';
export { sha256 } from './hash.js';
