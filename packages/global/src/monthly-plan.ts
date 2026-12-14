import { ASSETS } from '@stable-funds/contracts';
import { AllocationService, apportion } from './allocation.js';
import { ExecutionLedger } from './execution-ledger.js';
import { InstrumentRegistry } from './instruments.js';
import type { GlobalAsset, GlobalBlock, GlobalOperation, GlobalState, MonthlyPlan, OperationType } from './types.js';
import { activeRemaining, assertDate, assertMonth, copy, GLOBAL_BLOCKS } from './utils.js';
import type { V3Evaluation } from './v3.js';

interface DesiredOperation {
  block: GlobalBlock;
  asset: GlobalAsset;
  instrumentId: string | null;
  type: OperationType;
  targetCents: number;
  notBefore: string;
  signalSession: string | null;
  reason: string;
}

const keyOf = (operation: Pick<GlobalOperation, 'block' | 'asset'>): string => `${operation.block}:${operation.asset}`;

export class MonthlyPlanService {
  constructor(
    private readonly allocation = new AllocationService(),
    private readonly ledger = new ExecutionLedger(),
    private readonly now: () => Date = () => new Date(),
    private readonly monthOpening?: (month: string) => string,
  ) {}

  create(state: GlobalState, evaluation: V3Evaluation | null, month: string): GlobalState {
    assertMonth(month);
    const planId = `global-${month}`;
    const oldPlan = state.plans.find(plan => plan.id === planId) ?? null;
    const totalCents = oldPlan?.totalCents ?? state.config.monthlyTotalCents;
    const blockTargets = this.allocation.allocateMonthly(totalCents);
    const desired = this.desired(state, evaluation, month, blockTargets);
    const next = copy(state) as GlobalState & { operations: GlobalOperation[]; plans: MonthlyPlan[] };
    const timestamp = this.now().toISOString();
    const existing = next.operations.filter(operation => operation.planId === planId);
    const kept = new Set<string>();

    for (const wanted of desired) {
      const candidates = existing.filter(operation => keyOf(operation) === keyOf(wanted) && operation.status !== 'SUPERSEDED');
      const active = candidates.find(operation => ['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED'].includes(operation.status) && (operation.status === 'PENDING' || operation.instrumentId !== null || operation.executedCents > 0));
      const current = active ?? candidates.at(-1);
      if (current && (current.status === 'SETTLED' || ['SUBMITTED', 'PARTIALLY_EXECUTED'].includes(current.status) && (current.instrumentId !== null || current.executedCents > 0))) {
        kept.add(current.id);
        continue;
      }
      if (current && this.equivalent(current, wanted)) {
        kept.add(current.id);
        continue;
      }
      let constrained = wanted;
      if (wanted.block === 'V3') {
        const committedCents = existing.filter(operation => operation.block === 'V3' && ['SUBMITTED', 'PARTIALLY_EXECUTED', 'SETTLED'].includes(operation.status) && (operation.status === 'SETTLED' || operation.instrumentId !== null || operation.executedCents > 0))
          .reduce((sum, operation) => sum + operation.targetCents, 0);
        const targetCents = Math.min(wanted.targetCents, Math.max(0, blockTargets.V3 - committedCents));
        if (targetCents === 0) continue;
        constrained = targetCents === wanted.targetCents ? wanted : { ...wanted, targetCents, reason: 'Remaining core budget after submitted or executed commitments' };
      }
      const id = this.nextId(existing, planId, constrained);
      const replacement: GlobalOperation = {
        id, planId, ...constrained,
        status: 'PENDING', executedCents: 0, remainingCents: constrained.targetCents, reservedCents: 0,
        settlementDue: null, createdAt: timestamp, updatedAt: timestamp, executions: [],
        supersededBy: null, failureReason: null,
      };
      if (current?.status === 'PENDING') {
        const index = next.operations.findIndex(operation => operation.id === current.id);
        next.operations[index] = this.ledger.supersede(current, id);
      } else if (current && current.instrumentId === null && current.executedCents === 0 && ['SUBMITTED', 'PARTIALLY_EXECUTED'].includes(current.status)) {
        const index = next.operations.findIndex(operation => operation.id === current.id);
        next.operations[index] = this.ledger.cancel(current, 'Invalid submitted operation without instrument or executions');
      }
      next.operations.push(replacement);
      existing.push(replacement);
      kept.add(id);
    }

    for (const operation of next.operations.filter(operation => operation.planId === planId)) {
      if (operation.status !== 'PENDING' || kept.has(operation.id)) continue;
      const index = next.operations.findIndex(item => item.id === operation.id);
      next.operations[index] = this.ledger.supersede(operation, null);
    }

    const reservedStockCents = state.instruments.some(instrument => instrument.kind === 'STOCK') ? 0 : blockTargets.STOCK;
    const stockReserveCents = state.stockReserveCents - (oldPlan?.reservedStockCents ?? 0) + reservedStockCents;
    if (!Number.isSafeInteger(stockReserveCents) || stockReserveCents < 0) throw new RangeError('Stock reserve is inconsistent');
    next.stockReserveCents = stockReserveCents;
    const operationIds = next.operations.filter(operation => operation.planId === planId).map(operation => operation.id);
    const plan = this.summary(next.operations, {
      id: planId, month, allocationVersion: this.allocation.allocationVersion, totalCents, blockTargets,
      operationIds, reservedStockCents,
    });
    const planIndex = next.plans.findIndex(item => item.id === planId);
    if (planIndex < 0) next.plans.push(plan);
    else next.plans[planIndex] = plan;
    return next;
  }

  refresh(state: GlobalState, planId: string): GlobalState {
    const next = copy(state) as GlobalState & { plans: MonthlyPlan[] };
    const index = next.plans.findIndex(plan => plan.id === planId);
    if (index < 0) throw new Error('Monthly plan not found');
    next.plans[index] = this.summary(next.operations, next.plans[index]!);
    return next;
  }

  private desired(
    state: GlobalState,
    evaluation: V3Evaluation | null,
    month: string,
    targets: Record<GlobalBlock, number>,
  ): DesiredOperation[] {
    const registry = new InstrumentRegistry(state.instruments);
    // The rolling next contribution belongs to a different plan once this month has started.
    const next = evaluation?.nextContributionSession;
    const contributionDate = this.monthOpening?.(month) ?? (next?.startsWith(month + '-') ? next : `${month}-01`);
    assertDate(contributionDate, 'monthOpening');
    if (!contributionDate.startsWith(month + '-')) throw new RangeError('Opening session outside plan month');
    const notBefore = evaluation?.executionNotBefore ?? contributionDate;
    assertDate(notBefore, 'executionNotBefore');
    const signalSession = evaluation?.signal?.session ?? evaluation?.asOf ?? null;
    if (signalSession) assertDate(signalSession, 'signalSession');
    const operations: DesiredOperation[] = [];
    const currentTarget = evaluation?.dataStatus === 'CURRENT' ? evaluation.target : null;
    if (currentTarget) {
      const amounts = apportion(targets.V3, currentTarget, ASSETS);
      for (const asset of ASSETS) {
        const targetCents = amounts[asset];
        if (targetCents === 0) continue;
        const instrument = registry.forAsset(asset);
        operations.push({
          block: 'V3', asset, instrumentId: instrument?.id ?? null,
          type: asset === 'CASH' ? 'SUBSCRIPTION' : instrument?.kind === 'FUND' ? 'SUBSCRIPTION' : 'PURCHASE',
          targetCents, notBefore, signalSession,
          reason: instrument ? `${state.config.v3.strategyId} monthly target ${currentTarget[asset]} bps` : `${asset} is not configured; pending without an executable order`,
        });
      }
    }

    const stock = registry.selectedStock();
    if (stock && targets.STOCK > 0) operations.push(this.simple('STOCK', stock.asset, stock, targets.STOCK, contributionDate));
    for (const block of GLOBAL_BLOCKS.filter(block => block !== 'V3' && block !== 'STOCK')) {
      if (targets[block] === 0) continue;
      const instrument = registry.forAsset(block);
      operations.push(this.simple(block, block, instrument, targets[block], contributionDate));
    }
    return operations;
  }

  private simple(
    block: Exclude<GlobalBlock, 'V3'>, asset: GlobalAsset,
    instrument: { id: string; kind: string } | null, targetCents: number, notBefore: string,
  ): DesiredOperation {
    return {
      block, asset, instrumentId: instrument?.id ?? null,
      type: instrument?.kind === 'FUND' ? 'SUBSCRIPTION' : 'PURCHASE',
      targetCents, notBefore, signalSession: null,
      reason: instrument ? `GLOBAL_PORTFOLIO_${this.allocation.allocationVersion} monthly allocation` : `${block} is not configured; pending without an executable order`,
    };
  }

  private equivalent(operation: GlobalOperation, wanted: DesiredOperation): boolean {
    return operation.instrumentId === wanted.instrumentId && operation.type === wanted.type &&
      operation.targetCents === wanted.targetCents && operation.notBefore === wanted.notBefore &&
      operation.signalSession === wanted.signalSession && operation.reason === wanted.reason;
  }

  private nextId(existing: readonly GlobalOperation[], planId: string, wanted: DesiredOperation): string {
    const base = `${planId}:${wanted.block.toLowerCase()}:${wanted.asset.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    let revision = 0;
    for (const operation of existing) {
      if (operation.id === base) revision = Math.max(revision, 1);
      else if (operation.id.startsWith(`${base}:r`)) {
        const parsed = Number(operation.id.slice(base.length + 2));
        if (Number.isSafeInteger(parsed)) revision = Math.max(revision, parsed);
      }
    }
    return revision === 0 ? base : `${base}:r${revision + 1}`;
  }

  private summary(operations: readonly GlobalOperation[], plan: Omit<MonthlyPlan, 'executedCents' | 'pendingCents' | 'status'> | MonthlyPlan): MonthlyPlan {
    const own = operations.filter(operation => plan.operationIds.includes(operation.id));
    const executedCents = own.reduce((sum, operation) => sum + operation.executedCents, 0);
    const pendingCents = own.reduce((sum, operation) => sum + activeRemaining(operation), 0);
    const today = this.now().toISOString().slice(0, 10);
    const active = own.filter(operation => activeRemaining(operation) > 0);
    const status = pendingCents === 0 ? 'COMPLETE' :
      own.every(operation => operation.executions.length === 0) && active.every(operation => operation.status === 'PENDING' && operation.notBefore > today) ? 'FORECAST' : 'OPEN';
    return {
      id: plan.id, month: plan.month, allocationVersion: plan.allocationVersion, totalCents: plan.totalCents, blockTargets: plan.blockTargets,
      operationIds: plan.operationIds, executedCents, pendingCents,
      reservedStockCents: plan.reservedStockCents, status,
    };
  }
}
