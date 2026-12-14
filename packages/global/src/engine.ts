import { bitcoinReview, prepareBitcoin, recordBitcoinSale, validateBitcoin } from './bitcoin.js';
import type { StrategyConfig } from '@stable-funds/contracts';
import { AllocationService } from './allocation.js';
import { initialGlobalState } from './config.js';
import { ExecutionLedger } from './execution-ledger.js';
import { InstrumentRegistry } from './instruments.js';
import { instrumentHoldings, recordHolding, validateHoldingRecords } from './holdings.js';
import { MonthlyPlanService } from './monthly-plan.js';
import { ProjectionService } from './projection.js';
import { RebalancingService } from './rebalancing.js';
import type {
  BitcoinSaleInput, ExecutionInput, GlobalAllocationVersion, GlobalBlock, GlobalConfig, GlobalDashboard, GlobalOperation, GlobalState, HoldingInput, HoldingRecord,
  GlobalValuation, Instrument, InstrumentInput, MonthlyPlan, ProjectionPoint, ProjectionScenario, RebalanceProposal,
} from './types.js';
import { assertCents, assertMonth, copy } from './utils.js';
import { PortfolioValuationService, type PerformanceSeries } from './valuation.js';
import type { V3Evaluation } from './v3.js';

export interface GlobalPortfolioEngineOptions {
  now?: () => Date;
  monthOpening?: (month: string) => string;
  evaluation?: V3Evaluation | ((config: StrategyConfig) => V3Evaluation);
  performance?: PerformanceSeries | ((state: GlobalState) => PerformanceSeries);
}

export class GlobalPortfolioEngine {
  private current: GlobalState;
  private allocation: AllocationService;
  private readonly ledger: ExecutionLedger;
  private plans: MonthlyPlanService;
  private readonly rebalancing: RebalancingService;
  private readonly valuation: PortfolioValuationService;
  private readonly projections = new ProjectionService();
  private readonly now: () => Date;
  private readonly evaluation?: GlobalPortfolioEngineOptions['evaluation'];
  private readonly monthOpening?: (month: string) => string;
  private readonly performance?: GlobalPortfolioEngineOptions['performance'];

  constructor(state: GlobalState = initialGlobalState(), options: GlobalPortfolioEngineOptions = {}) {
    if (state.schemaVersion !== 1 || state.config.id !== 'GLOBAL_PORTFOLIO_V1') throw new RangeError('Unsupported global state');
    this.allocation = new AllocationService(state.config.allocationVersion);
    assertCents(state.config.monthlyTotalCents, 'monthlyTotalCents');
    assertCents(state.stockReserveCents, 'stockReserveCents');
    new InstrumentRegistry(state.instruments);
    if (state.config.v3.monthlyContributionCents !== this.allocation.v3Budget(state.config)) throw new RangeError('V3 budget must be exactly 60% of the global monthly total');
    this.monthOpening = options.monthOpening;
    this.now = options.now ?? (() => new Date());
    this.current = copy({ ...state, holdingRecords: state.holdingRecords ?? [] });
    validateBitcoin(this.current, this.now().toISOString().slice(0, 10));
    validateHoldingRecords(this.current, this.now().toISOString().slice(0, 10));
    this.evaluation = options.evaluation;
    this.performance = options.performance;
    this.ledger = new ExecutionLedger(this.now);
    this.plans = new MonthlyPlanService(this.allocation, this.ledger, this.now, this.monthOpening);
    this.rebalancing = new RebalancingService(this.now);
    this.valuation = new PortfolioValuationService(undefined, this.now);
  }

  get state(): GlobalState {
    return copy(this.current);
  }

  getConfig(): GlobalConfig {
    return copy(this.current.config);
  }

  updateMonthlyTotal(cents: number): GlobalConfig {
    assertCents(cents, 'monthlyTotalCents');
    const config: GlobalConfig = {
      ...this.current.config,
      monthlyTotalCents: cents,
      v3: { ...this.current.config.v3, monthlyContributionCents: this.allocation.allocateMonthly(cents).V3 },
    };
    this.current = { ...this.current, config };
    return copy(config);
  }
  updateAllocationVersion(allocationVersion: GlobalAllocationVersion): GlobalConfig {
    const allocation = new AllocationService(allocationVersion);
    const config: GlobalConfig = {
      ...this.current.config,
      allocationVersion,
      weightsBps: allocation.weightsBps,
      v3: { ...this.current.config.v3, monthlyContributionCents: allocation.allocateMonthly(this.current.config.monthlyTotalCents).V3 },
    };
    this.current = { ...this.current, config };
    this.allocation = allocation;
    this.plans = new MonthlyPlanService(allocation, this.ledger, this.now, this.monthOpening);
    return copy(config);
  }

  listInstruments(): Instrument[] {
    return new InstrumentRegistry(this.current.instruments).list();
  }

  saveInstrument(input: InstrumentInput): Instrument {
    const saved = new InstrumentRegistry(this.current.instruments).save(input);
    const operations = this.current.operations.map(op => op.bitcoinSaleId && !op.instrumentId && op.asset === saved.instrument.asset
      ? { ...op, instrumentId: saved.instrument.id, type: saved.instrument.kind === 'FUND' ? 'SUBSCRIPTION' as const : 'PURCHASE' as const } : op);
    const next = { ...this.current, instruments: saved.instruments, operations };
    validateBitcoin(next, this.now().toISOString().slice(0, 10));
    this.current = next;
    return { ...saved.instrument };
  }
  setStockHandled(month: string, handled: boolean): void {
    assertMonth(month);
    const months = this.current.stockHandledMonths ?? [];
    this.current = { ...this.current, stockHandledMonths: handled ? [...new Set([...months, month])] : months.filter(item => item !== month) };
  }

  getDashboard(): GlobalDashboard {
    const evaluation = this.evaluate();
    const bitcoin = bitcoinReview(this.current, this.now().toISOString().slice(0, 10));
    if (evaluation?.dataStatus !== 'CURRENT') bitcoin.suggestedCents = 0;
    const plan = [...this.current.plans].sort((left, right) => left.month.localeCompare(right.month)).at(-1) ?? null;
    const operations = plan ? this.current.operations.filter(operation => operation.planId === plan.id) : [];
    const performanceSeries = typeof this.performance === 'function' ? this.performance(this.state) : this.performance;
    return {
      bitcoin: copy(bitcoin),
      config: this.getConfig(), plan: copy(plan), operations: copy(operations),
      holdings: instrumentHoldings(this.current),
      valuations: this.rebalancing.valuations(this.current),
      performance: this.valuation.consolidate(this.current, performanceSeries),
      pendingCount: this.current.operations.filter(operation => ['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED'].includes(operation.status)).length,
      completedCount: this.current.operations.filter(operation => operation.status === 'SETTLED').length,
      dataStatus: evaluation?.dataStatus ?? 'UNAVAILABLE',
      lastSignalSession: evaluation?.signal?.session ?? evaluation?.asOf ?? null,
      nextContributionSession: evaluation?.nextContributionSession ?? null,
      evaluation: copy(evaluation),
      v3Rebalance: this.rebalancing.reviewV3(this.current, evaluation),
      stockHandledMonths: [...(this.current.stockHandledMonths ?? [])],
      annualReview: this.rebalancing.annualReview(this.current, Number(this.now().toISOString().slice(0, 4))),
    };
  }

  createMonthlyPlan(month = this.now().toISOString().slice(0, 7)): MonthlyPlan {
    this.current = this.plans.create(this.current, this.evaluate(), month);
    const plan = this.current.plans.find(item => item.id === `global-${month}`);
    if (!plan) throw new Error('Monthly plan creation failed');
    return copy(plan);
  }

  refreshPlan(planId: string): MonthlyPlan {
    const plan = this.current.plans.find(item => item.id === planId);
    if (!plan) throw new Error('Monthly plan not found');
    this.current = this.plans.create(this.current, this.evaluate(), plan.month);
    return copy(this.current.plans.find(item => item.id === planId)!);
  }

  linkPlanInstruments(planId: string): number {
    if (!this.current.plans.some(plan => plan.id === planId)) throw new Error('Monthly plan not found');
    const registry = new InstrumentRegistry(this.current.instruments);
    const candidates = this.current.operations.filter(operation => operation.planId === planId && operation.instrumentId === null && operation.executions.length === 0 && ['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED'].includes(operation.status));
    const missing = [...new Set(candidates.filter(operation => !registry.forAsset(operation.asset)).map(operation => operation.asset))];
    if (missing.length) throw new Error(`Configure primero los instrumentos para: ${missing.join(', ')}`);
    if (!candidates.length) return 0;
    const linked = new Set(candidates.map(operation => operation.id));
    const timestamp = this.now().toISOString();
    this.current = {
      ...this.current,
      operations: this.current.operations.map(operation => linked.has(operation.id)
        ? { ...operation, instrumentId: registry.forAsset(operation.asset)!.id, updatedAt: timestamp }
        : operation),
    };
    return linked.size;
  }

  submitOperation(id: string, input: ExecutionInput): GlobalOperation {
    return this.transition(id, operation => this.ledger.submit(operation, input));
  }

  confirmOperation(id: string, input: ExecutionInput): GlobalOperation {
    return this.transition(id, operation => this.ledger.confirm(operation, input));
  }

  cancelOperation(id: string, reason: string): GlobalOperation {
    return this.transition(id, operation => this.ledger.cancel(operation, reason));
  }

  failOperation(id: string, reason: string): GlobalOperation {
    return this.transition(id, operation => this.ledger.fail(operation, reason));
  }

  recordBitcoinSale(input: BitcoinSaleInput): void {
    const next = recordBitcoinSale(this.current, input, this.evaluate(), this.now);
    validateBitcoin(next, this.now().toISOString().slice(0, 10));
    this.current = next;
  }

  prepareBitcoin(id: string): void {
    this.current = prepareBitcoin(this.current, id, this.evaluate(), this.now);
  }

  recordHolding(input: HoldingInput): HoldingRecord {
    const recorded = recordHolding(this.current, input, this.now);
    this.current = recorded.state;
    return copy(recorded.holding);
  }

  recordValuation(input: { block: GlobalBlock; amountCents: number; effectiveAt: string }): GlobalValuation {
    const recorded = this.valuation.record(this.current, input);
    this.current = recorded.state;
    return { ...recorded.valuation };
  }

  annualReview(year = Number(this.now().toISOString().slice(0, 4))): RebalanceProposal {
    return copy(this.rebalancing.annualReview(this.current, year));
  }

  confirmAnnualReview(year = Number(this.now().toISOString().slice(0, 4))): GlobalOperation[] {
    const confirmed = this.rebalancing.confirmOperations(this.current, this.rebalancing.annualReview(this.current, year));
    this.current = confirmed.state;
    return copy(confirmed.operations);
  }

  getProjection(rates?: ProjectionScenario): ProjectionPoint[] {
    const scenarios = rates ? copy(rates) : this.current.projection;
    const performance = this.valuation.consolidate(this.current);
    const initialValueCents = this.current.plans.length === 0 && this.current.valuations.length === 0 && !this.current.holdingRecords?.length && !this.current.operations.some(operation => operation.executions.length) ? 0 : performance.currentValueCents;
    const points = this.projections.project(
      this.current.config.monthlyTotalCents,
      initialValueCents,
      scenarios,
      performance.contributedCents,
    );
    if (rates) this.current = { ...this.current, projection: copy(rates) };
    return points;
  }

  exportBackup(): GlobalState {
    return this.state;
  }

  private evaluate(): V3Evaluation | null {
    if (!this.evaluation) return null;
    return typeof this.evaluation === 'function' ? this.evaluation(this.current.config.v3) : this.evaluation;
  }

  private transition(id: string, change: (operation: GlobalOperation) => GlobalOperation): GlobalOperation {
    const index = this.current.operations.findIndex(operation => operation.id === id);
    if (index < 0) throw new Error(`Global operation not found: ${id}`);
    const previous = this.current.operations[index]!;
    if (previous.bitcoinSale || (previous.bitcoinSaleId && previous.status === 'SETTLED')) throw new Error('Esta operación ya está liquidada.');
    const operation = change(previous);
    if (operation === previous) return copy(previous);
    const operations = [...this.current.operations];
    operations[index] = operation;
    let next: GlobalState = { ...this.current, operations };
    if (operation.bitcoinSaleId) validateBitcoin(next, this.now().toISOString().slice(0, 10));
    if (operation.planId) next = this.plans.refresh(next, operation.planId);
    this.current = next;
    return copy(operation);
  }
}
