import { bitcoinCash } from './bitcoin.js';
import { calculateMetrics } from '@stable-funds/domain';
import type { NavPoint } from '@stable-funds/contracts';
import { blockHoldingValues, declaredContributedCents } from './holdings.js';
import type { GlobalBlock, GlobalPerformance, GlobalState, GlobalValuation } from './types.js';
import { activeRemaining, assertCents, assertDate, GLOBAL_BLOCKS } from './utils.js';

type Benchmark = GlobalPerformance['benchmarks'][number];
export interface PerformanceSeries {
  history?: readonly NavPoint[];
  benchmarks?: readonly { strategy: Benchmark['strategy']; nav: readonly NavPoint[] }[];
  sp500?: readonly NavPoint[];
  cash?: readonly NavPoint[];
}
export type PerformanceBase = Omit<GlobalPerformance, 'metrics' | 'alphaSp500' | 'sharpeVsCash' | 'benchmarks' | 'warnings'>;

function sameCashFlowDates(left: readonly NavPoint[], right: readonly NavPoint[]): boolean {
  return left.length === right.length && left.every((point, index) => point.session === right[index]?.session && point.externalFlowCents === right[index]?.externalFlowCents);
}

export class PerformanceAnalyticsService {
  analyze(base: PerformanceBase, series: PerformanceSeries = {}): GlobalPerformance {
    const history = series.history ?? [];
    const metrics = history.length >= 2 ? calculateMetrics(history) : null;
    const benchmarks = (series.benchmarks ?? []).map(benchmark => ({
      ...benchmark,
      metrics: history.length >= 2 && benchmark.nav.length >= 2 && sameCashFlowDates(history, benchmark.nav) ? calculateMetrics(benchmark.nav) : null,
    }));
    const sp500 = series.sp500 ?? [];
    const cash = series.cash ?? [];
    const sp500Metrics = sp500.length >= 2 && sameCashFlowDates(history, sp500) ? calculateMetrics(sp500) : null;
    const cashMetrics = cash.length >= 2 && sameCashFlowDates(history, cash) ? calculateMetrics(cash) : null;
    const alphaSp500 = metrics?.annualizedTwr != null && sp500Metrics?.annualizedTwr != null ? metrics.annualizedTwr - sp500Metrics.annualizedTwr : null;
    const sharpeVsCash = metrics?.annualizedTwr != null && cashMetrics?.annualizedTwr != null && metrics.volatility !== null && metrics.volatility > 0
      ? (metrics.annualizedTwr - cashMetrics.annualizedTwr) / metrics.volatility : null;
    const warnings = [...(base.currentValueCents === null ? ['Current value and profit require valuations for every active block'] : [])];
    if (history.length < 2) warnings.push('TWR, XIRR and risk metrics require at least two unitized portfolio observations');
    if (benchmarks.some(benchmark => benchmark.metrics === null)) warnings.push('Comparator metrics require matching portfolio dates and external contributions');
    if (!sp500Metrics) warnings.push('S&P 500 alpha requires matching dates and external contributions');
    if (!cashMetrics || metrics?.volatility == null || metrics.volatility === 0) warnings.push('Monetary Sharpe versus cash requires matching cash history and non-zero portfolio volatility');
    return { ...base, metrics, alphaSp500, sharpeVsCash, benchmarks, warnings };
  }
}

export class PortfolioValuationService {
  constructor(
    private readonly analytics = new PerformanceAnalyticsService(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  consolidate(state: GlobalState, series: PerformanceSeries = {}): GlobalPerformance {
    // A plan is money set aside only from its own month; before then just what has really been executed counts.
    const today = this.now().toISOString().slice(0, 10);
    const arrived = new Set(state.plans.filter(plan => plan.month <= today.slice(0, 7)).map(plan => plan.id));
    const contributedCents = declaredContributedCents(state) + state.plans.reduce((sum, plan) => sum + (arrived.has(plan.id) ? plan.totalCents : plan.executedCents), 0);
    assertCents(contributedCents, 'contributedCents');
    // Only remainders of arrived plans are already contributed cash; annual sales are still inside block valuations.
    const pendingCents = bitcoinCash(state) + state.operations.filter(operation => operation.planId !== null && arrived.has(operation.planId)).reduce((sum, operation) => sum + activeRemaining(operation), 0);
    assertCents(pendingCents, 'pendingCents');
    const reservedStockCents = state.plans.reduce((sum, plan) => sum + (arrived.has(plan.id) ? plan.reservedStockCents : 0), 0);
    assertCents(reservedStockCents, 'reservedStockCents');
    const latest = blockHoldingValues(state);
    const required = GLOBAL_BLOCKS.filter(block => state.config.weightsBps[block] > 0);
    const complete = required.every(block => latest.has(block));
    const investedCents = complete ? [...latest.values()].reduce((sum, value) => sum + value.amountCents, 0) : null;
    const currentValueCents = investedCents === null ? null : investedCents + pendingCents + reservedStockCents;
    if (currentValueCents !== null) assertCents(currentValueCents, 'currentValueCents');
    const profitCents = currentValueCents === null ? null : currentValueCents - contributedCents;
    if (profitCents !== null && !Number.isSafeInteger(profitCents)) throw new RangeError('Profit exceeds safe cents');
    return this.analytics.analyze({
      contributedCents, currentValueCents, profitCents,
      returnRatio: profitCents !== null && contributedCents > 0 ? profitCents / contributedCents : null,
      pendingCents, reservedStockCents,
    }, series);
  }

  record(state: GlobalState, input: { block: GlobalBlock; amountCents: number; effectiveAt: string }): { state: GlobalState; valuation: GlobalValuation } {
    if (!GLOBAL_BLOCKS.includes(input.block)) throw new RangeError('Invalid global block');
    assertCents(input.amountCents, 'amountCents');
    assertDate(input.effectiveAt, 'effectiveAt');
    if (input.effectiveAt > this.now().toISOString().slice(0, 10)) throw new RangeError('Valuation cannot be future dated');
    const coveredBitcoinIds = state.operations.filter(op => op.block === input.block && (op.bitcoinSale || op.bitcoinSaleId))
      .flatMap(op => op.executions.filter(e => e.effectiveAt === input.effectiveAt).map(e => e.id));
    const identical = state.valuations.find(valuation => valuation.block === input.block && valuation.effectiveAt === input.effectiveAt && valuation.amountCents === input.amountCents && (valuation.coveredBitcoinIds?.length ?? 0) === coveredBitcoinIds.length);
    if (identical) return { state, valuation: identical };
    const base = `valuation:${input.block.toLowerCase()}:${input.effectiveAt}`;
    const count = state.valuations.filter(valuation => valuation.id === base || valuation.id.startsWith(`${base}:`)).length;
    const valuation: GlobalValuation = {
      ...(coveredBitcoinIds.length ? { coveredBitcoinIds } : {}),
      id: count === 0 ? base : `${base}:${count + 1}`,
      block: input.block, amountCents: input.amountCents, effectiveAt: input.effectiveAt,
      createdAt: this.now().toISOString(),
    };
    return { state: { ...state, valuations: [...state.valuations, valuation] }, valuation };
  }
}
