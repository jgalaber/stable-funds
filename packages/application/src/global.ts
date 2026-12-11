import type { StrategyConfig } from '@stable-funds/contracts';
import type { ExecutionInput, GlobalBlock, GlobalConfig, GlobalDashboard, GlobalOperation, GlobalState, GlobalValuation, HoldingInput, HoldingRecord, Instrument, InstrumentInput, MonthlyPlan, ProjectionPoint, ProjectionScenario, RebalanceProposal } from '@stable-funds/global';
import { GlobalPortfolioEngine } from '@stable-funds/global';
import { BrowserStorage, GlobalRepository, LocalRepository } from '@stable-funds/infrastructure';
import { PortfolioService } from './index.js';
import type { V3Evaluation } from './v3.js';
import { restoreGlobalBackup, validateGlobalState, type GlobalBackup } from './global-backup.js';

export { GlobalRepository } from '@stable-funds/infrastructure';
export { restoreGlobalBackup, validateGlobalState } from './global-backup.js';
export type { GlobalBackup } from './global-backup.js';
export type { V3Evaluation } from './v3.js';

interface GlobalServiceOptions {
  now?: () => Date;
  evaluation?: (config: StrategyConfig) => V3Evaluation;
}

export class GlobalPortfolioService {
  private readonly now: () => Date;
  private readonly evaluation?: (config: StrategyConfig) => V3Evaluation;
  constructor(private readonly repository: GlobalRepository, options: GlobalServiceOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.evaluation = options.evaluation;
  }
  private engine(): GlobalPortfolioEngine {
    return new GlobalPortfolioEngine(this.repository.state, { now: this.now, evaluation: this.evaluation });
  }
  private change<T>(work: (engine: GlobalPortfolioEngine) => T): T {
    return this.repository.transaction(() => {
      const engine = this.engine();
      const result = work(engine);
      if (engine.state !== this.repository.state) this.repository.replace(engine.state);
      return result;
    });
  }
  getConfig(): GlobalConfig { return this.repository.state.config; }
  updateMonthlyTotal(cents: number): GlobalConfig { return this.change(engine => engine.updateMonthlyTotal(cents)); }
  listInstruments(): Instrument[] { return [...this.repository.state.instruments]; }
  saveInstrument(input: InstrumentInput): Instrument { return this.change(engine => engine.saveInstrument(input)); }
  getDashboard(): GlobalDashboard { return this.engine().getDashboard(); }
  createMonthlyPlan(month?: string): MonthlyPlan { return this.change(engine => engine.createMonthlyPlan(month)); }
  refreshPlan(planId: string): MonthlyPlan { return this.change(engine => engine.refreshPlan(planId)); }
  submitOperation(id: string, input: ExecutionInput): GlobalOperation { return this.change(engine => engine.submitOperation(id, input)); }
  confirmOperation(id: string, input: ExecutionInput): GlobalOperation { return this.change(engine => engine.confirmOperation(id, input)); }
  cancelOperation(id: string, reason: string): GlobalOperation { return this.change(engine => engine.cancelOperation(id, reason)); }
  failOperation(id: string, reason: string): GlobalOperation { return this.change(engine => engine.failOperation(id, reason)); }
  recordHolding(input: HoldingInput): HoldingRecord { return this.change(engine => engine.recordHolding(input)); }
  recordValuation(input: { block: GlobalBlock; amountCents: number; effectiveAt: string }): GlobalValuation { return this.change(engine => engine.recordValuation(input)); }
  annualReview(year?: number): RebalanceProposal { return this.engine().annualReview(year); }
  confirmAnnualReview(year?: number): GlobalOperation[] { return this.change(engine => engine.confirmAnnualReview(year)); }
  getProjection(rates?: ProjectionScenario): ProjectionPoint[] {
    return rates === undefined ? this.engine().getProjection() : this.change(engine => engine.getProjection(rates));
  }
  exportBackup(): GlobalState { return this.repository.exportBackup(); }
}

/** Durable global boundary; the synchronous service cannot bypass persistence. */
export class GlobalWorkspace {
  readonly service: GlobalPortfolioService;
  private queue: Promise<unknown> = Promise.resolve();
  private constructor(
    private readonly storage: BrowserStorage,
    private readonly repository: GlobalRepository,
    private readonly v3Repository: LocalRepository,
    private readonly now: () => Date,
    private revision: number,
    private readonly evaluation: (config: StrategyConfig) => V3Evaluation,
  ) {
    repository.protect();
    this.service = new GlobalPortfolioService(repository, { now, evaluation });
  }
  static async open(options: { now?: () => Date; evaluation?: (config: StrategyConfig) => V3Evaluation } = {}): Promise<GlobalWorkspace> {
    const storage = await BrowserStorage.open();
    const stored = await storage.loadGlobal();
    const now = options.now ?? (() => new Date());
    const repository = new GlobalRepository(validateGlobalState(stored.global, now().toISOString().slice(0, 10)));
    const v3Repository = new LocalRepository({ ...stored.personal, market: stored.market });
    const v3 = new PortfolioService(v3Repository, { now });
    const evaluation = options.evaluation ?? (config => v3.evaluateV3(config));
    return new GlobalWorkspace(storage, repository, v3Repository, now, stored.revision, evaluation);
  }
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }
  private async commit(candidate: GlobalRepository): Promise<void> {
    const revision = await this.storage.commitGlobal(this.revision, candidate.state);
    this.repository.replaceWith(candidate);
    this.revision = revision;
  }
  mutate<T>(work: (service: GlobalPortfolioService) => T): Promise<T> {
    return this.enqueue(async () => {
      const candidate = this.repository.fork();
      const result = candidate.transaction(() => work(new GlobalPortfolioService(candidate, { now: this.now, evaluation: this.evaluation })));
      if (result !== null && typeof result === 'object' && 'then' in result) throw new Error('GlobalWorkspace.mutate requiere una función síncrona');
      await this.commit(candidate);
      return result;
    });
  }
  exportJson(): string {
    const backup: GlobalBackup = { format: 'stable-funds-global', version: 1, exportedAt: this.now().toISOString(), ...this.repository.exportBackup() };
    return JSON.stringify(backup, null, 2) + '\n';
  }
  importJson(text: string): Promise<void> {
    return this.enqueue(async () => {
      const candidate = restoreGlobalBackup(JSON.parse(text), this.now().toISOString().slice(0, 10));
      await this.commit(candidate);
    });
  }
  reload(): Promise<void> {
    return this.enqueue(async () => {
      const stored = await this.storage.loadGlobal();
      const candidate = new GlobalRepository(validateGlobalState(stored.global, this.now().toISOString().slice(0, 10)));
      const v3Candidate = new LocalRepository({ ...stored.personal, market: stored.market });
      this.repository.replaceWith(candidate);
      this.v3Repository.replaceWith(v3Candidate);
      this.revision = stored.revision;
    });
  }
}
