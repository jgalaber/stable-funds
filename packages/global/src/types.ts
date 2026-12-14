import type { Asset, Metrics, NavPoint, PositionsCents, StrategyConfig, Transfer, WeightsBps } from '@stable-funds/contracts';
import type { V3Evaluation } from './v3.js';

export const GLOBAL_PORTFOLIO_ID = 'GLOBAL_PORTFOLIO_V1' as const;
export type GlobalAllocationVersion = 'V1' | 'V2';
export type GlobalBlock = 'V3' | 'STOCK' | 'HEALTHCARE' | 'GOLD' | 'EUROPE' | 'EMERGING_MARKETS' | 'BITCOIN';
export type GlobalAsset = 'WORLD' | 'SP500' | 'NASDAQ' | 'CASH' | 'HEALTHCARE' | 'GOLD' | 'EUROPE' | 'EMERGING_MARKETS' | 'BITCOIN' | `STOCK:${string}`;
export type OperationStatus = 'PENDING' | 'SUBMITTED' | 'PARTIALLY_EXECUTED' | 'SETTLED' | 'CANCELLED' | 'FAILED' | 'SUPERSEDED';
export type OperationType = 'SUBSCRIPTION' | 'TRANSFER' | 'PURCHASE' | 'SALE' | 'REDEMPTION';
export type InstrumentKind = 'FUND' | 'STOCK' | 'ETF' | 'ETC' | 'ETP';

export interface Instrument {
  id: string; asset: GlobalAsset; name: string; isin: string; entity: string; currency: 'EUR' | 'USD';
  kind: InstrumentKind; taxDeferred: boolean; costBps: number | null;
}
export type InstrumentInput = Omit<Instrument, 'id'> & { id?: string };

export interface GlobalConfig {
  id: typeof GLOBAL_PORTFOLIO_ID;
  monthlyTotalCents: number;
  allocationVersion: GlobalAllocationVersion;
  weightsBps: Readonly<Record<GlobalBlock, number>>;
  v3: StrategyConfig;
}

export interface ExecutionInput {
  amountCents: number; effectiveAt: string; units?: string; price?: number;
  feesCents?: number; notes?: string;
}
export interface ExecutionRecord extends ExecutionInput { id: string; createdAt: string }

export interface HoldingInput {
  instrumentId: string; investedCents: number; valueCents: number; effectiveAt: string;
  kind: 'OPENING' | 'CONTRIBUTION' | 'VALUATION';
}
export interface HoldingRecord extends HoldingInput {
  id: string; createdAt: string; coveredExecutionIds: readonly string[];
}
export interface InstrumentHolding {
  instrumentId: string; investedCents: number; valueCents: number | null; effectiveAt: string | null;
}

export interface BitcoinSaleInput {
  instrumentId: string; effectiveAt: string; grossCents: number; costCents: number; feesCents: number; taxReserveCents: number;
}

export interface GlobalOperation {
  bitcoinSale?: Pick<BitcoinSaleInput, 'costCents' | 'taxReserveCents'>;
  bitcoinSaleId?: string;
  id: string; planId: string | null; block: GlobalBlock; asset: GlobalAsset;
  instrumentId: string | null; type: OperationType; status: OperationStatus;
  targetCents: number; executedCents: number; remainingCents: number; reservedCents: number;
  notBefore: string; signalSession: string | null; settlementDue: string | null;
  reason: string; originAsset?: GlobalAsset; originCents?: number;
  createdAt: string; updatedAt: string; executions: readonly ExecutionRecord[];
  supersededBy: string | null; failureReason: string | null;
}
export interface MonthlyPlan {
  id: string; month: string; totalCents: number;
  allocationVersion: GlobalAllocationVersion;
  blockTargets: Readonly<Record<GlobalBlock, number>>;
  operationIds: readonly string[]; executedCents: number; pendingCents: number;
  reservedStockCents: number; status: 'FORECAST' | 'OPEN' | 'COMPLETE';
}

export interface BlockValuation {
  block: GlobalBlock; valueCents: number | null; asOf: string | null;
  targetBps: number; actualBps: number | null; targetCents: number | null; deviationCents: number | null;
}
export interface GlobalValuation { coveredBitcoinIds?: readonly string[]; id: string; block: GlobalBlock; amountCents: number; effectiveAt: string; createdAt: string }

export interface RebalanceOperationPreview {
  block: GlobalBlock; type: OperationType; asset: GlobalAsset; instrumentId: string | null;
  amountCents: number; originAsset?: GlobalAsset; originCents?: number; taxWarning: boolean; reason: string;
}
export interface V3RebalanceReview {
  available: boolean; needed: boolean; reason: string | null;
  equityCents: number | null; valuationAsOf: string | null;
  target: WeightsBps | null; current: PositionsCents | null; desired: PositionsCents | null;
  deviations: Readonly<Record<Asset, number>> | null;
  transfers: readonly Transfer[];
}
export interface RebalanceProposal {
  year: number; valuations: readonly BlockValuation[]; operations: readonly RebalanceOperationPreview[];
  contributionAlternativeCents: Readonly<Record<GlobalBlock, number>> | null;
  available: boolean; reason: string | null;
}

export interface ProjectionScenario { pessimistic: number | null; median: number | null; optimistic: number | null }
export interface ProjectionPoint {
  year: number; contributedCents: number;
  pessimisticCents: number | null; medianCents: number | null; optimisticCents: number | null;
}
export interface GlobalPerformance {
  contributedCents: number; currentValueCents: number | null; profitCents: number | null;
  returnRatio: number | null; pendingCents: number; reservedStockCents: number;
  metrics: Metrics | null; alphaSp500: number | null; sharpeVsCash: number | null;
  benchmarks: readonly { strategy: 'V3_N15' | 'WORLD_BH' | 'SP500_BH'; nav: readonly NavPoint[]; metrics: Metrics | null }[];
  warnings: readonly string[];
}

export interface GlobalDashboard {
  bitcoin: ReturnType<typeof import('./bitcoin.js').bitcoinReview>;
  config: GlobalConfig; plan: MonthlyPlan | null; operations: readonly GlobalOperation[];
  holdings: readonly InstrumentHolding[];
  valuations: readonly BlockValuation[]; performance: GlobalPerformance;
  pendingCount: number; completedCount: number; dataStatus: 'CURRENT' | 'STALE' | 'UNAVAILABLE';
  lastSignalSession: string | null; nextContributionSession: string | null;
  annualReview: RebalanceProposal;
  stockHandledMonths: readonly string[];
  evaluation: V3Evaluation | null;
  v3Rebalance: V3RebalanceReview;
}

export interface GlobalState {
  schemaVersion: 1; config: GlobalConfig; instruments: readonly Instrument[];
  plans: readonly MonthlyPlan[]; operations: readonly GlobalOperation[];
  valuations: readonly GlobalValuation[]; stockReserveCents: number;
  holdingRecords?: readonly HoldingRecord[];
  /** Months whose stock-picking reserve was handled outside Stable Funds; never a financial operation. */
  stockHandledMonths?: readonly string[];
  projection: ProjectionScenario;
}
