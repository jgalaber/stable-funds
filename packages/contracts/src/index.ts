// Normative shared contracts: specification revision 3.2, sections 4, 14, 15.
export const ASSETS = ['WORLD', 'SP500', 'NASDAQ', 'CASH'] as const;
export type Asset = typeof ASSETS[number];
export type Core = 'WORLD' | 'SP500';
export type CorePolicy = 'AUTO' | Core;
export type StrategyEngine = 'V3_BALANCED' | 'V3_N15';
export const NASDAQ15_STRATEGY_ID = 'V3_N15_FROZEN_20261210' as const;
export const NASDAQ15_DCA100_STRATEGY_ID = 'V3_N15_DCA100' as const;
export const V9_STRATEGY_ID = 'V9_CONGELADA_2026-12-13' as const;
export type Stage = 0 | 1 | 2 | 3;
export type SessionDate = string;
export type MoneyCents = number;
export type WeightsBps = Readonly<Record<Asset, number>>;
export type PositionsCents = Readonly<Record<Asset, MoneyCents>>;
export interface StrategyState {
  nasdaqWeak?: boolean;
  /** Absolute high in legacy engines, trailing 756-session high in V9. */
  athUsd: number; correctionStage: Stage; structuralLock: boolean; selectedCore: Core;
  coreGates: Readonly<Record<Core, boolean>>;
  covariance63: ReadonlyArray<ReadonlyArray<number>> | null;
  covarianceAsOf: SessionDate | null; lastTarget: WeightsBps | null;
  lastProcessedSession: SessionDate | null;
}
export interface MarketSnapshot {
  session: SessionDate; isCompleteMonthEnd: boolean; ndxCloseUsd: number; ndxSma200Usd: number;
  coreSma200Eur: Readonly<Record<Core, number>>; coreCloseEur: Readonly<Record<Core, number>>;
  v9?: {
    ndxHigh756Usd: number;
    worldCloseEur: number;
    worldSma200Eur: number;
    ratios126: Readonly<Record<Core | 'NASDAQ', number>> | null;
  };
  momentum126: Readonly<Record<Core, number>>;
  covariance63Annualized: ReadonlyArray<ReadonlyArray<number>> | null; sourceRevision: string;
  // Explicit historical replication only: unavailable warmup SMAs may be NaN.
  warmup?: 'STRICT' | 'RESEARCH_PERMISSIVE';
}
export interface StrategyConfig {
  strategyId: 'V3_BALANCED_DCA_SIMPLE_75' | 'V3_BALANCED_DCA_SIMPLE_75_FIXED_CORE' | typeof NASDAQ15_STRATEGY_ID | typeof NASDAQ15_DCA100_STRATEGY_ID | typeof V9_STRATEGY_ID;
  strategyVersion: '9.0' | '3.0' | '3.1' | '1.0' | '2.0'; contributionPolicyVersion: '1.0' | '2.0';
  corePolicy?: CorePolicy;
  /** Transfer from available core only, after defensive scaling. */
  nasdaqFloorBps?: 1500 | 5000;
  baseCurrency: 'EUR'; initialCapitalCents: number; monthlyContributionCents: number;
  contributionRiskCapBps: 7500 | 10000; drawdownThresholds: readonly [0.15, 0.20, 0.25];
  nasdaqBaseWeights: readonly [0, 0.5, 0.75, 1]; structuralDrawdown: 0.35;
  trendWindowSessions: 200; momentumWindowSessions: 126; momentumSwitchMargin: 0.02;
  covarianceWindowSessions: 63; annualizationSessions: 252; balancedVolatilityTrigger: 0.2;
  balancedRiskMultiplier: 0.75; executionLagSessions: 1;
  stressAdditionalTransitSessions: readonly [2, 4, 7]; stressDefaultTransitSessions: 4;
  stressFeeBps: 10; cashProxyAnnualReturn: 0; timeZone: 'Europe/Madrid';
  dailyCheckLocalTime: '23:30'; paperTradingOnly: true;
}
export interface Decision {
  state: StrategyState; target: WeightsBps; estimatedVolatility: number;
  reasonCodes: readonly string[]; changed: boolean;
}
export interface Transfer { from: Asset; to: Asset; amountCents: number }
export interface TransferPlan {
  current: PositionsCents; target: PositionsCents; transfers: readonly Transfer[];
  valuationAsOf: SessionDate; status: 'ESTIMATED' | 'BLOCKED_PENDING' | 'DATA_UNAVAILABLE';
  blockedReason?: string;
}
export interface MarketRow {
  session: SessionDate; ndxCloseUsd: number; worldEur: number; sp500Eur: number; nasdaqEur: number;
  // Price-only World for pre-2001 trend reconstruction, when supplied.
  worldTrendEur?: number;
  /** Remunerated money-market proxy; when absent, the legacy 0% cash model applies. */
  cashIndexEur?: number;
  /** Exact frozen contribution marker supplied by an auditable research dataset. */
  monthlyFlowCents?: number;
  source: string; sourceRevision: string; fetchedAt: string;
  complete: boolean; synthetic: boolean;
}
export interface PriceObservation {
  series: 'NDX_USD' | 'SPY_ADJ_USD' | 'QQQ_ADJ_USD' | 'WORLD_NET_EUR' | 'WORLD_PRICE_EUR' | 'WORLD_PRICE_USD';
  session: SessionDate; value: number; currency: 'EUR' | 'USD'; priceType: 'PRICE' | 'ADJUSTED' | 'NET_RETURN';
  source: string; fetchedAt: string; revision: string; complete: boolean;
}
export interface NavPoint {
  session: SessionDate; equityCents: number; externalFlowCents: number;
  nav: number; positions: PositionsCents; transitCents: number;
}
export interface CashFlow { session: SessionDate; amountCents: number }
export interface Metrics {
  initialCapitalCents: number; contributedCents: number; finalEquityCents: number; profitCents: number;
  twr: number | null; annualizedTwr: number | null; xirr: number | null;
  volatility: number | null; maxDrawdown: number | null; sharpe: number | null;
  sortino: number | null; calmar: number | null; peakDate: string | null;
  troughDate: string | null; recoveryDate: string | null;
  annual: readonly {year: number; return: number; volatility: number | null; maxDrawdown: number}[];
}
export type BacktestStrategy = 'V3_SIMPLE_75' | 'V3_SMART' | 'V3_NO_FLOWS' | 'V3_N15' | 'V3_N15_FROZEN_20261210' | 'CONTROL_50_50' | 'WORLD_BH' | 'SP500_BH' | 'NASDAQ_BH';
export interface ExecutionModel { additionalTransitSessions: 0 | 2 | 4 | 7; feeBps: number }
export interface BacktestOptions {
  strategy: BacktestStrategy; execution: ExecutionModel; config: StrategyConfig;
  start?: string; end?: string; warmup: 'STRICT' | 'RESEARCH_PERMISSIVE'; initialState?: StrategyState;
  /** Auditable replay of a supplied historical signal series; never valid for live decisions. */
  frozenTargets?: readonly {session: string; weights: WeightsBps}[];
}
export interface BacktestResult {
  strategy: BacktestStrategy; configHash: string; sourceRevisions: readonly string[];
  synthetic: boolean; sessions: number; contributionCount: number; signalCount: number;
  nav: readonly NavPoint[]; metrics: Metrics; finalState: StrategyState;
  signals: readonly {session: string; target: WeightsBps; reasonCodes: readonly string[]}[];
  executions: readonly {session: string; signalSession: string | null; kind: string; amountCents: number; costCents: number}[];
  totalCostsCents: number; turnoverCents: number; averageExposure: WeightsBps; warnings: readonly string[];
}
export interface Portfolio {
  id: string; name: string; mode: 'PAPER' | 'MANUAL'; config: StrategyConfig;
  configHash: string; createdAt: string; synthetic: boolean;
  startSession?: SessionDate;
}
export interface CreatePortfolioInput {
  id: string; name: string; mode: 'PAPER' | 'MANUAL'; initialCapitalCents: number;
  monthlyContributionCents: number; startSession: SessionDate; corePolicy: CorePolicy;
  strategy?: StrategyEngine;
}
export interface PortfolioConfigInput { monthlyContributionCents?: number; corePolicy?: CorePolicy; strategy?: StrategyEngine }
export interface GuidanceDto {
  kind: 'INITIAL_INVESTMENT' | 'REBALANCE' | 'PENDING' | 'DCA' | 'WAIT' | 'DATA_UNAVAILABLE';
  title: string; explanation: string; instructions: readonly string[];
  mode: 'PAPER' | 'MANUAL'; asOf: string | null; executionNotBefore: string | null; dueSession: string | null;
  amountCents: number | null; allocation: PositionsCents | null; transfers: readonly Transfer[]; signalId: string | null;
  dayZero: { plannedSession: string | null; plannedCapitalCents: number; recordedSession: string | null; recordedCapitalCents: number | null; initialInvestmentConfirmed: boolean; investmentSession: string | null; investedAmountCents: number | null };
  corePolicy: CorePolicy; selectedCore: Core | null; reasons: readonly string[];
}
export interface GuidedConfirmationInput { effectiveAt: string }
export interface GuidedConfirmationResult { kind: 'INITIAL_INVESTMENT' | 'REBALANCE' | 'DCA'; recordedEvents: number }
export interface LedgerEditInput { effectiveAt: string; amountCents: number }
export interface LedgerInput {
  idempotencyKey: string; type: 'CONTRIBUTION' | 'VALUATION' | 'TRANSFER_REQUESTED' | 'TRANSFER_CONFIRMED';
  effectiveAt: string; asset?: Asset; amountCents: number; from?: Asset; to?: Asset;
  isin?: string; units?: string; relatedEvent?: string;
}
export interface DataStatus {
  status: 'CURRENT' | 'STALE' | 'UNAVAILABLE' | 'SYNTHETIC'; lastSession: string | null;
  sources: readonly string[]; errors: readonly string[]; lastJob: unknown | null;
  warnings?: readonly string[];
}
export interface SummaryDto {
  portfolio: Portfolio; dataStatus: DataStatus; valuationAsOf: string | null;
  equityCents: number | null; contributedCents: number | null; profitCents: number | null;
  metrics: Metrics | null; state: StrategyState | null; snapshot: MarketSnapshot | null;
  estimatedVolatility: number | null; lastSignalSession: string | null;
  ndxDrawdown?: number | null;
}
export interface AllocationDto {
  positions: PositionsCents | null; target: WeightsBps | null; currentWeights: WeightsBps | null;
  driftBps: Readonly<Record<Asset, number>> | null; transitCents: number; valuationAsOf: string | null;
  driftCents?: Readonly<Record<Asset, number>> | null;
}
export interface ContributionPreviewDto {
  amountCents: number; allocation: PositionsCents | null; target: WeightsBps | null;
  policy: 'DCA_SIMPLE_75' | 'DCA100'; available: boolean; reason: string | null;
  nextSession?: SessionDate | null;
}
export interface SignalDto { id: string; session: string; target: WeightsBps; reasonCodes: readonly string[]; configHash: string }
export interface PlanDto extends Omit<TransferPlan, 'current' | 'target'> {
  id: string; signalId: string; superseded: boolean;
  current: PositionsCents | null; target: PositionsCents | null;
}
export interface Page<T> { items: readonly T[]; total: number; offset: number; limit: number }
export interface PerformanceDto {
  scope?: 'PORTFOLIO' | 'RESEARCH';
  nav: readonly NavPoint[]; metrics: Metrics | null;
  comparators: readonly {strategy: BacktestStrategy; nav: readonly NavPoint[]; metrics: Metrics}[];
  warnings: readonly string[];
}
