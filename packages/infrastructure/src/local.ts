import type { BacktestResult, MarketRow, PlanDto, Portfolio, SignalDto } from '@stable-funds/contracts';
import type { LocalBackup, LocalMarketInputs, LocalPersonalInputs } from '@stable-funds/contracts/local';
import type { ConfigurationRevision, DatasetAudit, LedgerRecord, Repository, StoredRun, StoredSnapshot } from '@stable-funds/contracts/repository';
import { latestCompleteSession, nextNyseSession } from './market/calendar.js';
import { buildSnapshots } from './market/snapshots.js';

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
const own = <T>(value: T): T => freeze(structuredClone(value));
type Derived = { snapshots: StoredSnapshot[]; ledger: LedgerRecord[]; signals: SignalDto[]; plans: PlanDto[]; result: BacktestResult | null };
type State = { personal: LocalPersonalInputs; market: LocalMarketInputs; derived: ReadonlyMap<string, Derived>; job: unknown | null };
const EMPTY_DERIVED: Derived = freeze({ snapshots: [], ledger: [], signals: [], plans: [], result: null });

/** Synchronous copy-on-write repository. Immutable roots make transactions and durable rollback cheap. */
export class LocalRepository implements Repository {
  private state: State;
  private readOnly = false;
  constructor(inputs?: LocalPersonalInputs & { market: LocalMarketInputs }) {
    this.state = { personal: own(inputs ? { portfolios: inputs.portfolios, configurations: inputs.configurations, ledger: inputs.ledger } : { portfolios: [], configurations: [], ledger: [] }), market: own(inputs?.market ?? { rows: [], audits: [] }), derived: new Map(), job: null };
  }
  fork(): LocalRepository { const fork = new LocalRepository(); fork.state = this.state; return fork; }
  replaceWith(repository: LocalRepository): void { this.state = repository.state; }
  protect(): void { this.readOnly = true; }
  private writable(): void { if (this.readOnly) throw new Error('Use BrowserWorkspace.mutate para guardar cambios de forma durable'); }
  personalInputs(): LocalPersonalInputs { return this.state.personal; }
  marketInputs(): LocalMarketInputs { return this.state.market; }
  exportBackup(exportedAt = new Date().toISOString()): LocalBackup {
    return { format: 'stable-funds-local', version: 1, exportedAt, ...this.state.personal, market: this.state.market };
  }
  transaction<T>(work: () => T): T {
    const before = this.state;
    try { return work(); } catch (error) { this.state = before; throw error; }
  }
  listPortfolios(): Portfolio[] { return this.state.personal.portfolios; }
  getPortfolio(id: string): Portfolio | null { return this.listPortfolios().find(portfolio => portfolio.id === id) ?? null; }
  savePortfolio(portfolio: Portfolio, revision: ConfigurationRevision): void {
    this.writable();
    const personal = this.state.personal;
    const revisions = [...this.configurations(portfolio.id).filter(item => item.effectiveSession !== revision.effectiveSession), own(revision)].sort((a, b) => a.effectiveSession.localeCompare(b.effectiveSession));
    this.state = { ...this.state, personal: freeze({ ...personal, portfolios: [...personal.portfolios.filter(item => item.id !== portfolio.id), own(portfolio)].sort((a, b) => a.id.localeCompare(b.id)), configurations: [...personal.configurations.filter(item => item.portfolioId !== portfolio.id), { portfolioId: portfolio.id, revisions }].sort((a, b) => a.portfolioId.localeCompare(b.portfolioId)) }) };
  }
  configurations(id: string): ConfigurationRevision[] { return this.state.personal.configurations.find(item => item.portfolioId === id)?.revisions ?? []; }
  marketRows(): MarketRow[] { return this.state.market.rows; }
  marketSnapshots(asOf: string, warmup: 'STRICT' | 'RESEARCH_PERMISSIVE') { return buildSnapshots(this.marketRows().filter(row => row.complete && row.session <= latestCompleteSession(asOf)), { asOf, warmup }); }
  latestExpectedSession(asOf: string): string { return latestCompleteSession(asOf); }
  nextSession(session: string): string { return nextNyseSession(session); }
  nextContributionSession(lastSession: string): string {
    const date = new Date(`${lastSession}T00:00:00Z`);
    return nextNyseSession(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10));
  }
  saveMarketRows(rows: readonly MarketRow[]): number {
    this.writable();
    const bySession = new Map(this.marketRows().map(row => [row.session, row]));
    let imported = 0;
    const prices = ['ndxCloseUsd', 'worldEur', 'sp500Eur', 'nasdaqEur', 'worldTrendEur', 'cashIndexEur', 'monthlyFlowCents', 'complete', 'synthetic'] as const;
    for (const row of rows) {
      const previous = bySession.get(row.session);
      if (previous && prices.every(key => previous[key] === row[key])) continue;
      if (previous?.sourceRevision === row.sourceRevision) throw new Error(`Revision ${row.sourceRevision} has conflicting prices on ${row.session}`);
      bySession.set(row.session, own(row)); imported++;
    }
    if (imported) this.state = { ...this.state, market: freeze({ ...this.state.market, rows: [...bySession.values()].sort((a, b) => a.session.localeCompare(b.session)) }) };
    return imported;
  }
  saveDatasetAudit(audit: DatasetAudit): void {
    this.writable();
    const existing = this.datasetAudits().find(item => item.id === audit.id);
    if (existing) { if (JSON.stringify(existing) !== JSON.stringify(audit)) throw new Error(`Conflicting dataset audit ${audit.id}`); return; }
    this.state = { ...this.state, market: freeze({ ...this.state.market, audits: [...this.datasetAudits(), own(audit)] }) };
  }
  datasetAudits(): DatasetAudit[] { return this.state.market.audits; }
  private derived(id: string): Derived { return this.state.derived.get(id) ?? EMPTY_DERIVED; }
  private saveDerived(id: string, derived: Derived): void {
    this.writable(); const entries = new Map(this.state.derived); entries.set(id, freeze(derived)); this.state = { ...this.state, derived: entries };
  }
  clearDerived(): void { this.writable(); this.state = { ...this.state, derived: new Map(), job: null }; }
  latestSnapshot(id: string): StoredSnapshot | null { return this.snapshots(id).at(-1) ?? null; }
  snapshots(id: string): StoredSnapshot[] { return this.derived(id).snapshots; }
  signals(id: string): SignalDto[] { return this.derived(id).signals; }
  plans(id: string): PlanDto[] { return this.derived(id).plans; }
  savePlan(id: string, plan: PlanDto, _configHash: string, _sourceRevision: string): void {
    this.saveDerived(id, { ...this.derived(id), plans: [...this.plans(id).filter(item => item.id !== plan.id), own(plan)].sort((a, b) => b.valuationAsOf.localeCompare(a.valuationAsOf) || a.id.localeCompare(b.id)) });
  }
  ledger(id: string): LedgerRecord[] { return [...this.state.personal.ledger.filter(event => event.portfolioId === id), ...this.derived(id).ledger].sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt)); }
  saveLedger(event: LedgerRecord): void {
    this.writable();
    if (this.state.personal.ledger.some(item => item.id === event.id || item.portfolioId === event.portfolioId && item.idempotencyKey === event.idempotencyKey)) throw new Error('Duplicate ledger event');
    this.state = { ...this.state, personal: freeze({ ...this.state.personal, ledger: [...this.state.personal.ledger, own(event)] }) };
  }
  replaceLedger(id: string, events: readonly LedgerRecord[]): void {
    this.writable();
    const personal = this.state.personal;
    this.state = { ...this.state, personal: freeze({ ...personal, ledger: [...personal.ledger.filter(event => event.portfolioId !== id), ...own([...events])] }) };
  }
  commitRun(id: string, run: StoredRun, replace: boolean): void {
    const previous = replace ? EMPTY_DERIVED : this.derived(id);
    const result = run.result;
    // Keep the repository contract, not replay's extra frames and simulation checkpoints.
    const retained: BacktestResult | null = result ? { strategy: result.strategy, configHash: result.configHash, sourceRevisions: result.sourceRevisions, synthetic: result.synthetic, sessions: result.sessions, contributionCount: result.contributionCount, signalCount: result.signalCount, nav: result.nav, metrics: result.metrics, finalState: result.finalState, signals: result.signals, executions: result.executions, totalCostsCents: result.totalCostsCents, turnoverCents: result.turnoverCents, averageExposure: result.averageExposure, warnings: result.warnings } : null;
    const stored = own({ ...run, result: retained });
    this.saveDerived(id, { snapshots: [...previous.snapshots, ...stored.snapshots], ledger: [...previous.ledger, ...stored.ledger], signals: [...previous.signals, ...stored.signals].sort((a, b) => b.session.localeCompare(a.session) || a.id.localeCompare(b.id)), plans: [...previous.plans, ...stored.plans].sort((a, b) => b.valuationAsOf.localeCompare(a.valuationAsOf) || a.id.localeCompare(b.id)), result: stored.result ?? previous.result });
  }
  result(id: string): BacktestResult | null { return this.derived(id).result; }
  saveJob(job: Parameters<Repository['saveJob']>[0]): void { this.writable(); this.state = { ...this.state, job: own(job) }; }
  lastJob(): unknown | null { return this.state.job; }
}
