import type { ExecutionRecord, GlobalBlock, GlobalState, HoldingInput, HoldingRecord, InstrumentHolding } from './types.js';
import { assertCents, assertDate, GLOBAL_BLOCKS } from './utils.js';

export function instrumentBlock(asset: string): GlobalBlock {
  return asset.startsWith('STOCK:') ? 'STOCK' : ['HEALTHCARE', 'GOLD', 'EUROPE', 'EMERGING_MARKETS', 'BITCOIN'].includes(asset) ? asset as GlobalBlock : 'V3';
}

interface Flow { costDelta?: number; bitcoin?: boolean; instrumentId: string; block: GlobalBlock; amountCents: number; execution: ExecutionRecord; external: boolean }
function executionFlows(state: GlobalState): Flow[] {
  const flows: Flow[] = [];
  for (const operation of state.operations) {
    if (!operation.instrumentId) continue;
    for (const execution of operation.executions) {
      const sale = operation.type === 'SALE' || operation.type === 'REDEMPTION';
      flows.push({ costDelta: operation.bitcoinSale ? -operation.bitcoinSale.costCents : undefined,
        bitcoin: !!(operation.bitcoinSale || operation.bitcoinSaleId), instrumentId: operation.instrumentId, block: operation.block, amountCents: execution.amountCents * (sale ? -1 : 1), execution, external: operation.planId !== null && !sale && operation.type !== 'TRANSFER' });
      if (operation.type === 'TRANSFER' && operation.originAsset) {
        const origin = state.instruments.find(instrument => instrument.asset === operation.originAsset);
        if (origin) flows.push({ instrumentId: origin.id, block: instrumentBlock(origin.asset), amountCents: -execution.amountCents, execution, external: false });
      }
    }
  }
  return flows;
}

function afterSnapshot(execution: ExecutionRecord, snapshot: HoldingRecord): boolean {
  return execution.effectiveAt > snapshot.effectiveAt || execution.effectiveAt === snapshot.effectiveAt && !snapshot.coveredExecutionIds.includes(execution.id);
}
function sameInput(left: HoldingInput, right: HoldingInput): boolean {
  return left.instrumentId === right.instrumentId && left.kind === right.kind && left.effectiveAt === right.effectiveAt && left.investedCents === right.investedCents && left.valueCents === right.valueCents;
}

/** Validate both restored records and engine inputs without requiring the application layer. */
export function validateHoldingRecords(state: GlobalState, today: string): void {
  const ids = new Set<string>(), inputs: HoldingInput[] = [], openings = new Map<string, HoldingRecord>();
  const flows = executionFlows(state);
  for (const record of state.holdingRecords ?? []) {
    if (!record || typeof record !== 'object' || typeof record.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,79}$/.test(record.id) || ids.has(record.id)) throw new RangeError('Invalid or duplicate holding ID');
    ids.add(record.id);
    validateInput(state, record, today);
    if (typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))) throw new RangeError('Invalid holding creation date');
    if (record.kind === 'VALUATION' && record.investedCents !== 0) throw new RangeError('Valuation cannot change invested cost');
    if (inputs.some(input => sameInput(input, record))) throw new RangeError('Duplicate holding input');
    inputs.push(record);
    if (!Array.isArray(record.coveredExecutionIds) || new Set(record.coveredExecutionIds).size !== record.coveredExecutionIds.length) throw new RangeError('Invalid covered executions');
    for (const id of record.coveredExecutionIds) {
      const covered = flows.find(flow => flow.execution.id === id && flow.instrumentId === record.instrumentId);
      if (!covered || covered.instrumentId !== record.instrumentId || covered.execution.effectiveAt > record.effectiveAt || record.kind === 'CONTRIBUTION') throw new RangeError('Invalid holding execution reference');
    }
    if (record.kind === 'OPENING') {
      if (openings.has(record.instrumentId)) throw new RangeError('Opening already recorded for instrument');
      openings.set(record.instrumentId, record);
    }
  }
  for (const record of state.holdingRecords ?? []) {
    const opening = openings.get(record.instrumentId);
    if (opening && record !== opening && (record.effectiveAt < opening.effectiveAt || record.kind === 'CONTRIBUTION' && (state.holdingRecords!.indexOf(record) < state.holdingRecords!.indexOf(opening)))) throw new RangeError('Holding cannot precede opening');
  }
  if (inputs.length) {
    assertCents(inputs.filter(input => input.kind !== 'VALUATION').reduce((sum, input) => sum + input.investedCents, 0), 'declared contributions');
    const holdings = instrumentHoldings(state);
    assertCents(holdings.reduce((sum, holding) => sum + holding.investedCents, 0), 'total invested');
    assertCents(holdings.reduce((sum, holding) => sum + (holding.valueCents ?? 0), 0), 'total holding value');
  }
}
function validateInput(state: GlobalState, input: HoldingInput, today: string): void {
  if (!input || !state.instruments.some(instrument => instrument.id === input.instrumentId)) throw new RangeError('Holding instrument not found');
  if (!['OPENING', 'CONTRIBUTION', 'VALUATION'].includes(input.kind)) throw new RangeError('Invalid holding kind');
  assertCents(input.investedCents, 'investedCents'); assertCents(input.valueCents, 'valueCents');
  assertDate(input.effectiveAt, 'effectiveAt');
  if (input.effectiveAt > today) throw new RangeError('Holding cannot be future dated');
  if (input.kind === 'CONTRIBUTION' && input.investedCents === 0) throw new RangeError('Contribution must have positive invested cents');
}

export function recordHolding(state: GlobalState, input: HoldingInput, now: () => Date): { state: GlobalState; holding: HoldingRecord } {
  validateInput(state, input, now().toISOString().slice(0, 10));
  const normalized: HoldingInput = { instrumentId: input.instrumentId, kind: input.kind, effectiveAt: input.effectiveAt, investedCents: input.kind === 'VALUATION' ? 0 : input.investedCents, valueCents: input.valueCents };
  const records = state.holdingRecords ?? [];
  const identical = records.find(record => sameInput(record, normalized));
  if (identical) return { state, holding: identical };
  let sequence = records.length + 1;
  while (records.some(record => record.id === `holding:${sequence}`)) sequence++;
  const holding: HoldingRecord = { ...normalized, id: `holding:${sequence}`, createdAt: now().toISOString(), coveredExecutionIds: input.kind === 'CONTRIBUTION' ? [] : [...new Set(executionFlows(state).filter(flow => flow.instrumentId === input.instrumentId && flow.execution.effectiveAt <= input.effectiveAt).map(flow => flow.execution.id))] };
  const next = { ...state, holdingRecords: [...records, holding] };
  validateHoldingRecords(next, now().toISOString().slice(0, 10));
  return { state: next, holding };
}

export function instrumentHoldings(state: GlobalState): InstrumentHolding[] {
  const flows = executionFlows(state);
  return state.instruments.map(instrument => {
    const records = (state.holdingRecords ?? []).filter(record => record.instrumentId === instrument.id);
    const ordered = [...records].sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || records.indexOf(a) - records.indexOf(b));
    const opening = ordered.find(record => record.kind === 'OPENING');
    const snapshots = ordered.filter(record => record.kind !== 'CONTRIBUTION');
    const snapshot = snapshots.at(-1);
    const ownFlows = flows.filter(flow => flow.instrumentId === instrument.id);
    const contributions = ordered.filter(record => record.kind === 'CONTRIBUTION');
    const investedCents = (opening?.investedCents ?? 0) + contributions.reduce((sum, record) => sum + record.investedCents, 0) + ownFlows.filter(flow => !opening || afterSnapshot(flow.execution, opening)).reduce((sum, flow) => sum + (flow.costDelta ?? flow.amountCents), 0);
    if (!Number.isSafeInteger(investedCents)) throw new RangeError('Holding invested cents exceed safe range');
    const known = records.length > 0 || ownFlows.length > 0;
    const recordedValue = known ? (snapshot?.valueCents ?? 0) + contributions.filter(record => !snapshot || ordered.indexOf(record) > ordered.indexOf(snapshot)).reduce((sum, record) => sum + record.valueCents, 0) + ownFlows.filter(flow => !snapshot || afterSnapshot(flow.execution, snapshot)).reduce((sum, flow) => sum + flow.amountCents, 0) : null;
    if (recordedValue !== null && !Number.isSafeInteger(recordedValue)) throw new RangeError('Holding value exceeds safe cents');
    // A legacy sale without its original position does not establish a negative balance.
    const valueCents = recordedValue !== null && recordedValue >= 0 ? recordedValue : null;
    const effectiveAt = [...records.map(record => record.effectiveAt), ...ownFlows.map(flow => flow.execution.effectiveAt)].sort().at(-1) ?? null;
    return { instrumentId: instrument.id, investedCents: Math.max(0, investedCents), valueCents, effectiveAt };
  });
}

/** Opening cost already includes executions covered by its inclusive baseline. */
export function declaredContributedCents(state: GlobalState): number {
  const records = state.holdingRecords ?? [];
  const declared = records.filter(record => record.kind !== 'VALUATION').reduce((sum, record) => sum + record.investedCents, 0);
  const covered = executionFlows(state).filter(flow => flow.external && records.some(record => record.kind === 'OPENING' && record.instrumentId === flow.instrumentId && !afterSnapshot(flow.execution, record))).reduce((sum, flow) => sum + flow.amountCents, 0);
  return declared - covered;
}

export function blockHoldingValues(state: GlobalState): Map<GlobalBlock, { amountCents: number; effectiveAt: string | null }> {
  const holdings = instrumentHoldings(state);
  const flows = executionFlows(state);
  const result = new Map<GlobalBlock, { amountCents: number; effectiveAt: string | null }>();
  for (const block of GLOBAL_BLOCKS) {
    const own = holdings.filter(holding => instrumentBlock(state.instruments.find(instrument => instrument.id === holding.instrumentId)!.asset) === block && holding.valueCents !== null);
    const latest = state.valuations.filter(valuation => valuation.block === block).reduce<GlobalState['valuations'][number] | undefined>((previous, valuation) => !previous || valuation.effectiveAt > previous.effectiveAt || valuation.effectiveAt === previous.effectiveAt && valuation.createdAt >= previous.createdAt ? valuation : previous, undefined);
    const lastHoldingDate = own.map(holding => holding.effectiveAt!).sort().at(-1) ?? null;
    // A same-day sale or reinvestment may have been recorded after the aggregate snapshot.
    const delta = latest ? flows.filter(flow => flow.bitcoin && flow.block === block && flow.execution.effectiveAt === latest.effectiveAt &&
      !latest.coveredBitcoinIds?.includes(flow.execution.id)).reduce((sum, flow) => sum + flow.amountCents, 0) : 0;
    // A block valuation is an alternative snapshot, never an additional position.
    if (latest && (!lastHoldingDate || latest.effectiveAt >= lastHoldingDate)) {
      result.set(block, { amountCents: latest.amountCents + delta, effectiveAt: latest.effectiveAt });
    } else if (latest && !(state.holdingRecords ?? []).some(record => record.kind !== 'CONTRIBUTION' && instrumentBlock(state.instruments.find(instrument => instrument.id === record.instrumentId)!.asset) === block && record.effectiveAt > latest.effectiveAt)) {
      const executions = flows.filter(flow => flow.block === block && flow.execution.effectiveAt > latest.effectiveAt);
      const contributions = (state.holdingRecords ?? []).filter(record => record.kind === 'CONTRIBUTION' && record.effectiveAt > latest.effectiveAt && instrumentBlock(state.instruments.find(instrument => instrument.id === record.instrumentId)!.asset) === block);
      result.set(block, { amountCents: latest.amountCents + delta + executions.reduce((sum, flow) => sum + flow.amountCents, 0) + contributions.reduce((sum, record) => sum + record.valueCents, 0), effectiveAt: lastHoldingDate });
    } else if (own.length > 0) {
      result.set(block, { amountCents: own.reduce((sum, holding) => sum + holding.valueCents!, 0), effectiveAt: lastHoldingDate });
    }
    const value = result.get(block);
    if (value) assertCents(value.amountCents, 'block.valueCents');
  }
  // An unassigned stock-picking block is uninvested; its reserve is accounted separately.
  if (!result.has('STOCK') && !state.instruments.some(instrument => instrument.kind === 'STOCK' && instrument.asset.startsWith('STOCK:'))) {
    result.set('STOCK', { amountCents: 0, effectiveAt: null });
  }
  return result;
}
