import { apportion } from './allocation.js';
import { InstrumentRegistry } from './instruments.js';
import type { BlockValuation, GlobalAsset, GlobalBlock, GlobalOperation, GlobalState, OperationType, RebalanceOperationPreview, RebalanceProposal } from './types.js';
import { GLOBAL_BLOCKS } from './utils.js';

function blockAsset(block: GlobalBlock, registry: InstrumentRegistry): { asset: GlobalAsset | null; instrumentId: string | null; kind: string | null; taxDeferred: boolean } {
  if (block === 'STOCK') {
    const stock = registry.selectedStock();
    return stock ? { asset: stock.asset, instrumentId: stock.id, kind: stock.kind, taxDeferred: stock.taxDeferred } : { asset: null, instrumentId: null, kind: null, taxDeferred: false };
  }
  const asset: GlobalAsset = block === 'V3' ? 'WORLD' : block;
  const instrument = registry.forAsset(asset);
  return { asset, instrumentId: instrument?.id ?? null, kind: instrument?.kind ?? null, taxDeferred: instrument?.taxDeferred ?? false };
}

export class RebalancingService {
  constructor(private readonly now: () => Date = () => new Date()) {}

  valuations(state: GlobalState): BlockValuation[] {
    const latest = new Map<GlobalBlock, { amountCents: number; effectiveAt: string; createdAt: string }>();
    for (const valuation of state.valuations) {
      const previous = latest.get(valuation.block);
      if (!previous || valuation.effectiveAt > previous.effectiveAt || valuation.effectiveAt === previous.effectiveAt && valuation.createdAt >= previous.createdAt) {
        latest.set(valuation.block, valuation);
      }
    }
    const complete = GLOBAL_BLOCKS.every(block => latest.has(block));
    const total = complete ? GLOBAL_BLOCKS.reduce((sum, block) => sum + latest.get(block)!.amountCents, 0) : null;
    if (total !== null && !Number.isSafeInteger(total)) throw new RangeError('Portfolio valuation exceeds safe cents');
    const targets = total !== null && total > 0 ? apportion(total, state.config.weightsBps, GLOBAL_BLOCKS) : null;
    return GLOBAL_BLOCKS.map(block => {
      const valuation = latest.get(block);
      const targetCents = total === 0 ? 0 : targets?.[block] ?? null;
      return {
        block,
        valueCents: valuation?.amountCents ?? null,
        asOf: valuation?.effectiveAt ?? null,
        targetBps: state.config.weightsBps[block],
        actualBps: total !== null && total > 0 && valuation ? Math.round(valuation.amountCents / total * 10000) : null,
        targetCents: complete ? targetCents : null,
        deviationCents: complete && valuation && targetCents !== null ? valuation.amountCents - targetCents : null,
      };
    });
  }

  annualReview(state: GlobalState, year: number): RebalanceProposal {
    if (!Number.isSafeInteger(year) || year < 2000 || year > 9999) throw new RangeError('Invalid review year');
    const valuations = this.valuations(state);
    const missing = valuations.filter(valuation => valuation.valueCents === null).map(valuation => valuation.block);
    if (missing.length) {
      return { year, valuations, operations: [], contributionAlternativeCents: null, available: false, reason: `Missing valuations: ${missing.join(', ')}` };
    }
    const registry = new InstrumentRegistry(state.instruments);
    const operations: RebalanceOperationPreview[] = [];
    const unavailable: string[] = [];
    for (const valuation of valuations) {
      const amount = valuation.deviationCents!;
      if (amount === 0) continue;
      const selected = blockAsset(valuation.block, registry);
      if (selected.asset === null || selected.instrumentId === null && amount > 0) {
        unavailable.push(valuation.block);
        continue;
      }
      const sale = amount > 0;
      const type: OperationType = sale ? selected.taxDeferred ? 'REDEMPTION' : 'SALE' : selected.kind === 'FUND' ? 'SUBSCRIPTION' : 'PURCHASE';
      operations.push({
        block: valuation.block, type, asset: selected.asset, instrumentId: selected.instrumentId,
        amountCents: Math.abs(amount), ...(sale ? { originAsset: selected.asset, originCents: Math.abs(amount) } : {}),
        taxWarning: selected.kind === 'ETC' || selected.kind === 'ETP' || selected.kind === 'STOCK',
        reason: `Annual ${year} review; manual confirmation required${selected.kind === 'ETC' || selected.kind === 'ETP' || selected.kind === 'STOCK' ? '; potential taxable sale' : ''}`,
      });
    }
    return {
      year, valuations, operations,
      contributionAlternativeCents: this.contributionAlternative(state, valuations),
      available: unavailable.length === 0,
      reason: unavailable.length ? `No executable rebalance instrument for: ${unavailable.join(', ')}` : null,
    };
  }

  confirmOperations(state: GlobalState, proposal: RebalanceProposal): { state: GlobalState; operations: GlobalOperation[] } {
    if (!proposal.available) throw new Error(proposal.reason ?? 'Annual review is unavailable');
    const operations = [...state.operations];
    const confirmed: GlobalOperation[] = [];
    const timestamp = this.now().toISOString();
    for (const preview of proposal.operations) {
      const id = `rebalance-${proposal.year}:${preview.block.toLowerCase()}`;
      const existing = operations.find(operation => operation.id === id);
      if (existing) {
        confirmed.push(existing);
        continue;
      }
      const operation: GlobalOperation = {
        id, planId: null, block: preview.block, asset: preview.asset, instrumentId: preview.instrumentId,
        type: preview.type, status: 'PENDING', targetCents: preview.amountCents, executedCents: 0,
        remainingCents: preview.amountCents, reservedCents: 0, notBefore: timestamp.slice(0, 10),
        signalSession: null, settlementDue: null, reason: preview.reason,
        ...(preview.originAsset !== undefined ? { originAsset: preview.originAsset } : {}),
        ...(preview.originCents !== undefined ? { originCents: preview.originCents } : {}),
        createdAt: timestamp, updatedAt: timestamp, executions: [], supersededBy: null, failureReason: null,
      };
      operations.push(operation);
      confirmed.push(operation);
    }
    return { state: { ...state, operations }, operations: confirmed };
  }

  private contributionAlternative(state: GlobalState, valuations: readonly BlockValuation[]): Record<GlobalBlock, number> | null {
    let requiredTotal = 0;
    for (const valuation of valuations) {
      const weight = state.config.weightsBps[valuation.block];
      if (weight > 0) requiredTotal = Math.max(requiredTotal, Math.ceil(valuation.valueCents! / (weight / 10000)));
    }
    if (!Number.isSafeInteger(requiredTotal)) return null;
    const targets = apportion(requiredTotal, state.config.weightsBps, GLOBAL_BLOCKS);
    return Object.fromEntries(GLOBAL_BLOCKS.map(block => [block, Math.max(0, targets[block] - valuations.find(valuation => valuation.block === block)!.valueCents!)])) as Record<GlobalBlock, number>;
  }
}
