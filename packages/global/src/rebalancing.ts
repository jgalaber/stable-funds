import { bitcoinCash } from './bitcoin.js';
import { ASSETS } from '@stable-funds/contracts';
import { buildTransferPlan } from '@stable-funds/domain';
import { apportion } from './allocation.js';
import { InstrumentRegistry } from './instruments.js';
import { instrumentHoldings, blockHoldingValues } from './holdings.js';
import type { BlockValuation, GlobalAsset, GlobalBlock, GlobalOperation, GlobalState, OperationType, RebalanceOperationPreview, RebalanceProposal, V3RebalanceReview } from './types.js';
import type { V3Evaluation } from './v3.js';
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

  reviewV3(state: GlobalState, evaluation: V3Evaluation | null): V3RebalanceReview {
    const empty = (reason: string): V3RebalanceReview => ({ available: false, needed: false, reason, equityCents: null, valuationAsOf: null, target: evaluation?.target ?? null, current: null, desired: null, deviations: null, transfers: [] });
    if (evaluation?.dataStatus !== 'CURRENT' || !evaluation.target) return empty('Actualice el mercado para comprobar el balanceo.');
    if (state.operations.some(operation => operation.type === 'TRANSFER' && ['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED'].includes(operation.status))) return empty('Hay traspasos pendientes. Confirme su resultado antes de calcular otro rebalanceo.');
    const holdings = instrumentHoldings(state);
    const current = { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 0 };
    const dates: string[] = [];
    const missing: string[] = [];
    for (const asset of ASSETS) {
      const ids = state.instruments.filter(instrument => instrument.asset === asset).map(instrument => instrument.id);
      const positions = holdings.filter(holding => ids.includes(holding.instrumentId));
      if (positions.length !== ids.length || positions.some(holding => holding.valueCents === null || holding.effectiveAt === null)) {
        missing.push(asset);
        continue;
      }
      current[asset] = positions.reduce((sum, holding) => sum + holding.valueCents!, 0);
      dates.push(...positions.map(holding => holding.effectiveAt!));
    }
    if (missing.length) return empty(`Faltan valoraciones por activo: ${missing.join(', ')}. Un importe desconocido no equivale a cero.`);
    const equityCents = ASSETS.reduce((sum, asset) => sum + current[asset], 0);
    const valuationAsOf = dates.sort()[0]!;
    if (equityCents === 0) return { available: true, needed: false, reason: 'La cartera V9 está valorada en cero; no hay traspasos que proponer.', equityCents, valuationAsOf, target: evaluation.target, current, desired: current, deviations: { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 0 }, transfers: [] };
    const plan = buildTransferPlan(current, evaluation.target, valuationAsOf);
    const deviations = Object.fromEntries(ASSETS.map(asset => [asset, current[asset] - plan.target[asset]])) as V3RebalanceReview['deviations'];
    const thresholdCents = Math.max(10000, Math.floor(equityCents * 0.02));
    const needed = ASSETS.some(asset => Math.abs(deviations![asset]) >= thresholdCents);
    return {
      available: true, needed,
      reason: needed ? `Desviación superior a 2 puntos porcentuales o 100 EUR (el mayor). Umbral actual: ${thresholdCents} céntimos.` : 'La desviación no supera el umbral de revisión.',
      equityCents, valuationAsOf, target: evaluation.target, current, desired: plan.target,
      deviations, transfers: needed ? plan.transfers : [],
    };
  }

  valuations(state: GlobalState): BlockValuation[] {
    const latest = blockHoldingValues(state);
    const required = GLOBAL_BLOCKS.filter(block => state.config.weightsBps[block] > 0);
    const complete = required.every(block => latest.has(block));
    const total = complete ? [...latest.values()].reduce((sum, value) => sum + value.amountCents, 0) : null;
    if (total !== null && !Number.isSafeInteger(total)) throw new RangeError('Portfolio valuation exceeds safe cents');
    const targets = total !== null && total > 0 ? apportion(total, state.config.weightsBps, GLOBAL_BLOCKS) : null;
    return GLOBAL_BLOCKS.map(block => {
      const valuation = latest.get(block);
      const targetCents = total === 0 ? 0 : targets?.[block] ?? (state.config.weightsBps[block] === 0 ? 0 : null);
      return {
        block, valueCents: valuation?.amountCents ?? null, asOf: valuation?.effectiveAt ?? null,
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
    const missing = valuations.filter(valuation => valuation.targetBps > 0 && valuation.valueCents === null).map(valuation => valuation.block);
    if (missing.length) {
      return { year, valuations, operations: [], contributionAlternativeCents: null, available: false, reason: `Missing valuations: ${missing.join(', ')}` };
    }
    // Bitcoin surplus is managed separately. Include its earmarked cash in V9 and
    // balance the other blocks only against each other, keeping their relative weights.
    const cash = bitcoinCash(state);
    const total = valuations.reduce((sum, item) => sum + item.valueCents!, cash);
    const bitcoin = valuations.find(item => item.block === 'BITCOIN')!.valueCents!;
    const targets = apportion(total, state.config.weightsBps, GLOBAL_BLOCKS);
    if (bitcoin > targets.BITCOIN) {
      const remaining = total - bitcoin;
      const weight = 10000 - state.config.weightsBps.BITCOIN;
      let assigned = 0;
      for (const block of ['GOLD', 'HEALTHCARE', 'STOCK', 'EUROPE', 'EMERGING_MARKETS'] as const) {
        targets[block] = Math.floor(remaining / weight) * state.config.weightsBps[block]
          + Math.floor((remaining % weight) * state.config.weightsBps[block] / weight);
        assigned += targets[block];
      }
      targets.V3 = remaining - assigned;
      targets.BITCOIN = bitcoin;
    }
    const registry = new InstrumentRegistry(state.instruments);
    const operations: RebalanceOperationPreview[] = [];
    const unavailable: string[] = [];
    for (const valuation of valuations) {
      if (valuation.valueCents === null || valuation.deviationCents === null) continue;
      const amount = valuation.valueCents + (valuation.block === 'V3' ? cash : 0) - targets[valuation.block];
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
      if (weight > 0 && valuation.valueCents !== null) requiredTotal = Math.max(requiredTotal, Math.ceil(valuation.valueCents / (weight / 10000)));
    }
    if (!Number.isSafeInteger(requiredTotal)) return null;
    const targets = apportion(requiredTotal, state.config.weightsBps, GLOBAL_BLOCKS);
    return Object.fromEntries(GLOBAL_BLOCKS.map(block => [block, Math.max(0, targets[block] - (valuations.find(valuation => valuation.block === block)?.valueCents ?? 0))])) as Record<GlobalBlock, number>;
  }
}
