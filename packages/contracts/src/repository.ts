import type { BacktestResult, LedgerInput, MarketRow, NavPoint, PlanDto, Portfolio, SignalDto, StrategyConfig, StrategyState, MarketSnapshot } from './index.js';

export interface ConfigurationRevision { configHash: string; config: StrategyConfig; effectiveSession: string; createdAt: string }
export interface StoredSnapshot {
  portfolioId: string; session: string; configHash: string; sourceRevision: string;
  state: StrategyState; snapshot: MarketSnapshot; estimatedVolatility: number;
  simulationState: unknown; nav: NavPoint | null;
}
export interface LedgerRecord extends LedgerInput {
  id: string; portfolioId: string; status: 'CONFIRMED' | 'PENDING'; configHash: string; sourceRevision: string;
}
export interface DatasetAudit { id: string; createdAt: string; payload: unknown; warnings: readonly string[]; restrictedSessions: readonly string[]; coveredSessions?: readonly string[]; firstSession?: string; initialAthUsd?: number }
export interface StoredRun {
  snapshots: readonly StoredSnapshot[]; ledger: readonly LedgerRecord[]; signals: readonly SignalDto[];
  plans: readonly PlanDto[]; result: BacktestResult | null;
}
export interface Repository {
  transaction<T>(work: () => T): T;
  listPortfolios(): Portfolio[];
  getPortfolio(id: string): Portfolio | null;
  savePortfolio(portfolio: Portfolio, revision: ConfigurationRevision): void;
  configurations(id: string): ConfigurationRevision[];
  marketRows(): MarketRow[];
  marketSnapshots(asOf: string, warmup: 'STRICT' | 'RESEARCH_PERMISSIVE'): MarketSnapshot[];
  latestExpectedSession(asOf: string): string | null;
  nextContributionSession(lastSession: string): string;
  nextSession(session: string): string;
  saveMarketRows(rows: readonly MarketRow[]): number;
  saveDatasetAudit(audit: DatasetAudit): void;
  datasetAudits(): DatasetAudit[];
  latestSnapshot(id: string): StoredSnapshot | null;
  snapshots(id: string): StoredSnapshot[];
  signals(id: string): SignalDto[];
  plans(id: string): PlanDto[];
  savePlan(id: string, plan: PlanDto, configHash: string, sourceRevision: string): void;
  ledger(id: string): LedgerRecord[];
  saveLedger(event: LedgerRecord): void;
  replaceLedger(id: string, events: readonly LedgerRecord[]): void;
  commitRun(id: string, run: StoredRun, replace: boolean): void;
  result(id: string): BacktestResult | null;
  saveJob(job: {id: string; portfolioId?: string; session?: string; status: 'SUCCESS' | 'FAILED'; error: string | null; at: string}): void;
  lastJob(): unknown | null;
}
