import { V9_STRATEGY_ID, NASDAQ15_DCA100_STRATEGY_ID, NASDAQ15_STRATEGY_ID, type CorePolicy, type StrategyConfig, type StrategyEngine } from '@stable-funds/contracts';
import { assertMoney } from './money.js';

export const DEFAULT_CONFIG: StrategyConfig = Object.freeze({
  strategyId: 'V3_BALANCED_DCA_SIMPLE_75', strategyVersion: '3.0', contributionPolicyVersion: '1.0',
  baseCurrency: 'EUR', initialCapitalCents: 500000, monthlyContributionCents: 15000,
  contributionRiskCapBps: 7500,
  drawdownThresholds: Object.freeze([0.15, 0.20, 0.25] as const),
  nasdaqBaseWeights: Object.freeze([0, 0.5, 0.75, 1] as const),
  structuralDrawdown: 0.35, trendWindowSessions: 200, momentumWindowSessions: 126,
  momentumSwitchMargin: 0.02, covarianceWindowSessions: 63, annualizationSessions: 252,
  balancedVolatilityTrigger: 0.20, balancedRiskMultiplier: 0.75, executionLagSessions: 1,
  stressAdditionalTransitSessions: Object.freeze([2, 4, 7] as const), stressDefaultTransitSessions: 4,
  stressFeeBps: 10, cashProxyAnnualReturn: 0, timeZone: 'Europe/Madrid',
  dailyCheckLocalTime: '23:30', paperTradingOnly: true,
});

export const NASDAQ15_CONFIG: StrategyConfig = Object.freeze({
  ...DEFAULT_CONFIG,
  strategyId: NASDAQ15_STRATEGY_ID,
  strategyVersion: '1.0',
  monthlyContributionCents: 40000,
  nasdaqFloorBps: 1500,
});

export const NASDAQ15_DCA100_CONFIG: StrategyConfig = Object.freeze({
  ...NASDAQ15_CONFIG,
  strategyId: NASDAQ15_DCA100_STRATEGY_ID,
  strategyVersion: '2.0', contributionPolicyVersion: '2.0',
  contributionRiskCapBps: 10000,
});

export const V9_CONFIG: StrategyConfig = Object.freeze({
  ...NASDAQ15_DCA100_CONFIG,
  strategyId: V9_STRATEGY_ID,
  strategyVersion: '9.0',
  nasdaqFloorBps: 5000,
});

export const V9_HIGH_SESSIONS = 756;

export const isNasdaq15Config = (config: StrategyConfig): boolean => config.strategyId === NASDAQ15_STRATEGY_ID || config.strategyId === NASDAQ15_DCA100_STRATEGY_ID;
export const isNasdaq15Dca100Config = (config: StrategyConfig): boolean => config.strategyId === NASDAQ15_DCA100_STRATEGY_ID;

export function createStrategyConfig(
  engine: StrategyEngine = 'V3_BALANCED',
  initialCapitalCents = 500000,
  monthlyContributionCents?: number,
  corePolicy: CorePolicy = 'AUTO',
): StrategyConfig {
  if (engine === 'V3_N15') {
    if (corePolicy !== 'AUTO') throw new RangeError('V3_N15 uses the frozen monthly momentum core');
    return validateConfig({ ...NASDAQ15_DCA100_CONFIG, initialCapitalCents, monthlyContributionCents: monthlyContributionCents ?? NASDAQ15_DCA100_CONFIG.monthlyContributionCents });
  }
  if (engine !== 'V3_BALANCED') throw new RangeError('Unknown strategy engine');
  const fixed = corePolicy !== 'AUTO';
  return validateConfig({
    ...DEFAULT_CONFIG,
    initialCapitalCents,
    monthlyContributionCents: monthlyContributionCents ?? DEFAULT_CONFIG.monthlyContributionCents,
    ...(fixed ? { corePolicy, strategyId: 'V3_BALANCED_DCA_SIMPLE_75_FIXED_CORE' as const, strategyVersion: '3.1' as const } : {}),
  });
}

export function validateConfig(config: StrategyConfig): StrategyConfig {
  if (config === null || typeof config !== 'object') throw new TypeError('Configuration required');
  const allowed = new Set([...Object.keys(DEFAULT_CONFIG), 'corePolicy', 'nasdaqFloorBps']);
  for (const key of Object.keys(config)) if (!allowed.has(key)) throw new RangeError(`Unknown configuration key: ${key}`);
  assertMoney(config.initialCapitalCents, 'initialCapitalCents');
  assertMoney(config.monthlyContributionCents, 'monthlyContributionCents');

  if (isNasdaq15Config(config) || config.strategyId === V9_STRATEGY_ID) {
    const base = config.strategyId === V9_STRATEGY_ID ? V9_CONFIG : isNasdaq15Dca100Config(config) ? NASDAQ15_DCA100_CONFIG : NASDAQ15_CONFIG;
    if (config.strategyVersion !== base.strategyVersion || config.contributionPolicyVersion !== base.contributionPolicyVersion || config.contributionRiskCapBps !== base.contributionRiskCapBps || config.nasdaqFloorBps !== base.nasdaqFloorBps || (config.corePolicy ?? 'AUTO') !== 'AUTO') throw new RangeError('Invalid frozen identity, contribution policy or core policy');
    for (const key of Object.keys(DEFAULT_CONFIG) as (keyof StrategyConfig)[]) {
      if (key === 'strategyId' || key === 'strategyVersion' || key === 'contributionPolicyVersion' || key === 'contributionRiskCapBps' || key === 'initialCapitalCents' || key === 'monthlyContributionCents') continue;
      const expected = DEFAULT_CONFIG[key], value = config[key];
      const equal = Array.isArray(expected)
        ? Array.isArray(value) && value.length === expected.length && expected.every((item, index) => item === value[index])
        : value === expected;
      if (!equal) throw new RangeError(`Frozen ${base.strategyId} parameter: ${key}`);
    }
    return Object.freeze({ ...base, initialCapitalCents: config.initialCapitalCents, monthlyContributionCents: config.monthlyContributionCents });
  }

  if (config.nasdaqFloorBps !== undefined) throw new RangeError('Nasdaq floor is exclusive to V3_N15 and V9');
  const policy = config.corePolicy ?? 'AUTO';
  if (!['AUTO', 'WORLD', 'SP500'].includes(policy)) throw new RangeError('Invalid core policy');
  const fixed = policy !== 'AUTO';
  if (config.strategyId !== (fixed ? 'V3_BALANCED_DCA_SIMPLE_75_FIXED_CORE' : DEFAULT_CONFIG.strategyId) || config.strategyVersion !== (fixed ? '3.1' : '3.0')) throw new RangeError('Core policy requires its explicit strategy version');
  for (const key of Object.keys(DEFAULT_CONFIG) as (keyof StrategyConfig)[]) {
    if (key === 'strategyId' || key === 'strategyVersion' || key === 'initialCapitalCents' || key === 'monthlyContributionCents') continue;
    const expected = DEFAULT_CONFIG[key], value = config[key];
    const equal = Array.isArray(expected)
      ? Array.isArray(value) && value.length === expected.length && expected.every((item, index) => item === value[index])
      : value === expected;
    if (!equal) throw new RangeError(`Frozen strategy parameter: ${key}`);
  }
  // Legacy configuration and its hash remain byte-for-byte compatible.
  return Object.freeze({ ...DEFAULT_CONFIG, initialCapitalCents: config.initialCapitalCents, monthlyContributionCents: config.monthlyContributionCents, ...(fixed ? {corePolicy:policy,strategyId:'V3_BALANCED_DCA_SIMPLE_75_FIXED_CORE' as const,strategyVersion:'3.1' as const} : {}) });
}
