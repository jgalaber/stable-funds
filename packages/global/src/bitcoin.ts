import { ASSETS } from '@stable-funds/contracts';
import { apportion } from './allocation.js';
import { ExecutionLedger } from './execution-ledger.js';
import { blockHoldingValues, instrumentHoldings } from './holdings.js';
import type { BitcoinSaleInput, GlobalOperation, GlobalState } from './types.js';
import { activeRemaining, assertCents, assertDate, GLOBAL_BLOCKS } from './utils.js';
import type { V3Evaluation } from './v3.js';

export function saleAmounts({ grossCents, costCents, feesCents, taxReserveCents }: Omit<BitcoinSaleInput, 'instrumentId' | 'effectiveAt'>) {
  return { gainCents: grossCents - feesCents - costCents, netCents: grossCents - feesCents - taxReserveCents };
}

function saleHistory(state: GlobalState) {
  return state.operations.flatMap(op => {
    if (!op.bitcoinSale) return [];
    const execution = op.executions[0]!;
    const amounts = { grossCents: execution.amountCents, feesCents: execution.feesCents ?? 0, ...op.bitcoinSale };
    const { gainCents, netCents } = saleAmounts(amounts);
    const orders = state.operations.filter(order => order.bitcoinSaleId === op.id);
    const pendingCents = netCents - orders.reduce((sum, order) => sum + order.executedCents, 0);
    return [{ id: op.id, effectiveAt: execution.effectiveAt, ...amounts, gainCents, netCents, pendingCents, orders }];
  }).reverse();
}

export function bitcoinCash(state: GlobalState): number {
  const cash = saleHistory(state).reduce((sum, sale) => sum + sale.pendingCents, 0);
  assertCents(cash, 'bitcoinCash');
  return cash;
}

export function bitcoinReview(state: GlobalState, today: string) {
  const values = blockHoldingValues(state);
  const blocks = GLOBAL_BLOCKS.filter(block => state.config.weightsBps[block] > 0);
  const hasSelectedStock = state.instruments.some(instrument => instrument.kind === 'STOCK');
  const missing = blocks.filter(block => !values.has(block) && !(block === 'STOCK' && !hasSelectedStock));
  const arrivedPlans = state.plans.filter(plan => plan.month <= today.slice(0, 7));
  const arrivedPlanIds = new Set(arrivedPlans.map(plan => plan.id));
  const pending = state.operations.filter(operation => operation.planId !== null && arrivedPlanIds.has(operation.planId))
    .reduce((sum, operation) => sum + activeRemaining(operation), 0);
  const reservedStock = arrivedPlans.reduce((sum, plan) => sum + plan.reservedStockCents, 0);
  const cashCents = bitcoinCash(state);
  const baseCents = missing.length ? null : [...values.values()].reduce((sum, value) => sum + value.amountCents, pending + reservedStock + cashCents);
  if (baseCents !== null) assertCents(baseCents, 'bitcoinBase');
  const bitcoin = values.get('BITCOIN');
  const weight = baseCents && bitcoin ? bitcoin.amountCents / baseCents : null;
  const suggestedCents = weight !== null && weight >= 0.025 ? bitcoin!.amountCents - Math.round(baseCents! / 50) : 0;
  const oldest = blocks.map(block => values.get(block)?.effectiveAt).filter(Boolean).sort()[0];
  return { weight, baseCents, cashCents, suggestedCents, missing, oldest, valueCents: bitcoin?.amountCents ?? null, asOf: bitcoin?.effectiveAt, sales: saleHistory(state) };
}

function pendingOperation(id: string, targetCents: number, notBefore: string, timestamp: string): GlobalOperation {
  return {
    id, planId: null, block: 'BITCOIN', asset: 'BITCOIN', instrumentId: null, type: 'SALE',
    status: 'PENDING', targetCents, executedCents: 0, remainingCents: targetCents, reservedCents: 0,
    notBefore, signalSession: null, settlementDue: null, reason: 'Venta de bitcoin para reinvertir en V9',
    createdAt: timestamp, updatedAt: timestamp, executions: [], supersededBy: null, failureReason: null,
  };
}

// Freeze one allocation per sale. A stale signal leaves the balance in cash until explicitly prepared.
export function prepareBitcoin(state: GlobalState, id: string, evaluation: V3Evaluation | null, now: () => Date): GlobalState {
  const sale = saleHistory(state).find(item => item.id === id);
  if (!sale) throw new Error('No se encuentra la venta.');
  if (sale.orders.length || evaluation?.dataStatus !== 'CURRENT' || !evaluation.target) return state;
  const amounts = apportion(sale.netCents, evaluation.target, ASSETS);
  const notBefore = [sale.effectiveAt, evaluation.executionNotBefore ?? ''].sort()[1]!;
  const orders = ASSETS.filter(asset => amounts[asset] > 0).map((asset): GlobalOperation => {
    const instrument = state.instruments.find(item => item.asset === asset);
    return {
      ...pendingOperation(id + ':' + asset, amounts[asset], notBefore, now().toISOString()),
      block: 'V3', asset, instrumentId: instrument?.id ?? null, bitcoinSaleId: id,
      type: instrument && instrument.kind !== 'FUND' ? 'PURCHASE' : 'SUBSCRIPTION',
      signalSession: evaluation.signal?.session ?? evaluation.asOf,
      reason: 'Reinversión del neto de bitcoin en V9. Registre solo compras ya ejecutadas.',
    };
  });
  return { ...state, operations: [...state.operations, ...orders] };
}

export function recordBitcoinSale(state: GlobalState, input: BitcoinSaleInput, evaluation: V3Evaluation | null, now: () => Date): GlobalState {
  const { instrumentId, effectiveAt, costCents, grossCents, feesCents, taxReserveCents } = input;
  const timestamp = now().toISOString();
  assertDate(effectiveAt);
  for (const amount of [costCents, grossCents, feesCents, taxReserveCents]) assertCents(amount, 'importe');
  if (saleAmounts(input).netCents <= 0) throw new Error('La comisión y la reserva deben dejar un neto positivo.');
  if (!state.instruments.some(item => item.id === instrumentId && item.asset === 'BITCOIN')) throw new Error('Seleccione un instrumento de bitcoin.');
  const holding = instrumentHoldings(state).find(item => item.instrumentId === instrumentId)!;
  const block = blockHoldingValues(state).get('BITCOIN');
  if (!holding.valueCents || !block || grossCents > Math.min(holding.valueCents, block.amountCents)) throw new Error('Revise el valor de bitcoin antes de la venta. No puede vender más de lo registrado.');
  if (costCents > holding.investedCents || (grossCents === holding.valueCents && costCents !== holding.investedCents)) throw new Error('El coste vendido debe respetar el coste de la posición. En una venta total, indique todo el coste.');
  if (effectiveAt > timestamp.slice(0, 10) || effectiveAt < holding.effectiveAt! || effectiveAt < (block.effectiveAt ?? '')) throw new Error('Use una fecha entre el último registro de bitcoin y hoy.');
  if (state.operations.some(op => op.bitcoinSale && op.instrumentId === instrumentId && op.executedCents === grossCents && op.executions[0]?.effectiveAt === effectiveAt))
    throw new Error('Ya se registró una venta de ese importe y fecha.');
  const ledger = new ExecutionLedger(now);
  let sequence = state.operations.length + 1;
  while (state.operations.some(op => op.id === 'btc-sale-' + sequence || op.id.startsWith('btc-sale-' + sequence + ':'))) sequence++;
  const id = 'btc-sale-' + sequence;
  const sale = ledger.confirm({
    ...pendingOperation(id, grossCents, effectiveAt, timestamp), instrumentId, bitcoinSale: { costCents, taxReserveCents },
  }, { amountCents: grossCents, effectiveAt, feesCents });
  const operations = state.operations.map(op => {
    if (op.block !== 'BITCOIN' || op.type !== 'SALE' || !activeRemaining(op)) return op;
    if (op.status !== 'PENDING') throw new Error('Ya hay una venta de bitcoin en curso.');
    return ledger.supersede(op, id);
  });
  return prepareBitcoin({ ...state, operations: [...operations, sale] }, id, evaluation, now);
}

export function validateBitcoin(state: GlobalState, today: string): void {
  const invalid = () => { throw new Error('Venta de bitcoin o reinversión V9 incoherente.'); };
  for (const op of state.operations) {
    if (!op.bitcoinSale && op.bitcoinSaleId === undefined) continue;
    const instrument = state.instruments.find(item => item.id === op.instrumentId);
    assertDate(op.notBefore);
    if (op.planId !== null || op.originAsset || (op.instrumentId !== null && instrument?.asset !== op.asset) ||
        op.executions.some(e => e.effectiveAt > today || e.effectiveAt < op.notBefore || e.amountCents <= 0)) invalid();
    if (op.bitcoinSale) {
      assertCents(op.bitcoinSale.costCents, 'costCents');
      assertCents(op.bitcoinSale.taxReserveCents, 'taxReserveCents');
      if (op.bitcoinSaleId !== undefined || op.block !== 'BITCOIN' || op.asset !== 'BITCOIN' || !instrument ||
          op.type !== 'SALE' || op.status !== 'SETTLED' || op.executions.length !== 1 || op.remainingCents !== 0) invalid();
    } else {
      const parent = state.operations.find(item => item.id === op.bitcoinSaleId && item.bitcoinSale);
      if (!parent || op.notBefore < parent.executions[0]!.effectiveAt || op.block !== 'V3' || !ASSETS.some(asset => asset === op.asset) ||
          !['SUBSCRIPTION', 'PURCHASE'].includes(op.type) || !['PENDING', 'PARTIALLY_EXECUTED', 'SETTLED'].includes(op.status) ||
          op.targetCents <= 0 || (op.status === 'PENDING') !== (op.executedCents === 0) || (!instrument && op.executedCents) || (op.status === 'SETTLED') !== (op.remainingCents === 0)) invalid();
    }
  }
  for (const snapshot of state.valuations) {
    const ids = snapshot.coveredBitcoinIds;
    if (ids && (new Set(ids).size !== ids.length || ids.some(id => !state.operations.some(op =>
      (op.bitcoinSale || op.bitcoinSaleId) && op.block === snapshot.block &&
      op.executions.some(fill => fill.id === id && fill.effectiveAt === snapshot.effectiveAt))))) invalid();
  }
  for (const sale of saleHistory(state)) {
    if (sale.netCents <= 0 || sale.pendingCents < 0 || new Set(sale.orders.map(order => order.asset)).size !== sale.orders.length ||
        (sale.orders.length && sale.orders.reduce((sum, order) => sum + order.targetCents, 0) !== sale.netCents)) invalid();
  }
}
