import { sha256 } from '@stable-funds/domain';
import { ASSETS, type BacktestOptions, type BacktestResult, type BacktestStrategy, type Decision, type ExecutionModel, type MarketRow, type MarketSnapshot, type NavPoint, type PositionsCents, type StrategyConfig, type StrategyState, type WeightsBps } from '@stable-funds/contracts';
import { allocateCents, calculateContribution, calculateMetrics, calculateSmartContribution, createStrategyConfig, decide, initialState, isNasdaq15Config, isNasdaq15Dca100Config, sma, validateConfig, validateWeights } from '@stable-funds/domain';
import { buildSnapshots } from '@stable-funds/infrastructure/market';

const RISK = ['WORLD', 'SP500', 'NASDAQ'] as const;
type RiskAsset = typeof RISK[number];
const ZERO: PositionsCents = { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 0 };
const WORLD: WeightsBps = { WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 };
const CONTROL: WeightsBps = { WORLD: 5000, SP500: 0, NASDAQ: 5000, CASH: 0 };
export const COMPARISON_STRATEGIES: readonly BacktestStrategy[] = Object.freeze(['V3_SIMPLE_75', 'V3_SMART', 'V3_NO_FLOWS', 'V3_N15', 'CONTROL_50_50', 'WORLD_BH', 'SP500_BH', 'NASDAQ_BH']);
export const EXECUTION_MODELS: Readonly<Record<'IDEAL' | 'TRANSIT_2' | 'TRANSIT_4' | 'TRANSIT_7', ExecutionModel>> = Object.freeze({
  IDEAL: Object.freeze({ additionalTransitSessions: 0, feeBps: 0 }),
  TRANSIT_2: Object.freeze({ additionalTransitSessions: 2, feeBps: 10 }),
  TRANSIT_4: Object.freeze({ additionalTransitSessions: 4, feeBps: 10 }),
  TRANSIT_7: Object.freeze({ additionalTransitSessions: 7, feeBps: 10 }),
});
export interface ReplayOptions extends BacktestOptions {
  configSchedule?: readonly { effectiveSession: string; config: StrategyConfig }[];
}
export interface SimulationState {
  asOf: string;
  units: Readonly<Record<RiskAsset, string>>;
  cashCents: number;
  /** Units of the remunerated monetary proxy, when supplied by the dataset. */
  moneyUnits?: string;
  transitCents: number;
  target: WeightsBps;
  pendingSignal: { signalSession: string; target: WeightsBps; remainingSessions: number } | null;
  pendingPurchases: readonly {
    kind: 'REBALANCE' | 'CONTRIBUTION'; signalSession: string | null; target: WeightsBps;
    dueSession: string | null; remainingSessions: number; allocationCents: PositionsCents | null;
  }[];
  settlements: readonly { amountCents: number; remainingSessions: number }[];
}
export interface ReplayFrame {
  session: string; snapshot: MarketSnapshot; decision: Decision;
  /** Current engine output, before any execution-in-progress freeze. */
  computedTarget: WeightsBps;
  simulationState: SimulationState; configHash: string;
}
export interface SimulationReplayResult extends BacktestResult {
  simulationState: SimulationState;
  frames: readonly ReplayFrame[];
  daysWithOperations: number;
  averageOpportunityReserveCents: 0;
  maximumOpportunityReserveCents: 0;
  execution: ExecutionModel;
  warmup: BacktestOptions['warmup'];
  configuration: StrategyConfig;
  configSchedule: ReplayOptions['configSchedule'];
}
interface PendingSignal { signalSession: string; target: WeightsBps; due: number }
interface Purchase { kind: 'REBALANCE' | 'CONTRIBUTION'; signalSession: string | null; target: WeightsBps; due: number; allocation: PositionsCents | null }
interface Settlement { amount: number; due: number }

function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b, 'en')).map(([key, item]) => [key, normalized(item)]));
  return value;
}
export function configHash(config: StrategyConfig): string {
  const canonical = validateConfig(config);
  return sha256(JSON.stringify(normalized(canonical)));
}
const sum = (positions: PositionsCents): number => ASSETS.reduce((total, asset) => total + positions[asset], 0);
function requireDate(value: string, field: string): void {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error(`Invalid ${field}`);
}

/** Full-history replay. Prior-window signals are retained; only capital and flows restart. */
export function replay(rows: readonly MarketRow[], options: ReplayOptions): SimulationReplayResult {
  validateConfig(options.config);
  const g = options.execution.additionalTransitSessions;
  if (![0, 2, 4, 7].includes(g) || options.execution.feeBps !== (g === 0 ? 0 : 10)) throw new Error('Execution model is frozen: ideal 0 bps, or 2/4/7 additional sessions at 10 bps');
  if (![...COMPARISON_STRATEGIES, 'V3_N15_FROZEN_20261210'].includes(options.strategy)) throw new Error('Unknown backtest strategy');
  if (options.strategy === 'V3_N15_FROZEN_20261210' && isNasdaq15Dca100Config(options.config)) throw new Error('Frozen N15 replay requires frozen N15 configuration');
  if (rows.length === 0) throw new Error('Replay requires market rows');
  if (options.start) requireDate(options.start, 'start');
  if (options.end) requireDate(options.end, 'end');
  const end = options.end ?? rows[rows.length - 1]!.session;
  requireDate(end, 'end');
  if (options.start && options.start > end) throw new Error('start must not follow end');
  const schedule = options.configSchedule ?? [];
  for (let i = 0; i < schedule.length; i++) {
    const item = schedule[i]!;
    requireDate(item.effectiveSession, 'config effectiveSession');
    validateConfig(item.config);
    if (i > 0 && schedule[i - 1]!.effectiveSession >= item.effectiveSession) throw new Error('Configuration schedule must be strictly ordered');
  }
  const configAt = (session: string): StrategyConfig => {
    let config = options.config;
    for (const item of schedule) { if (item.effectiveSession > session) break; config = item.config; }
    return config;
  };
  // Validate order even outside the selected window: silently sorting masks revisions/duplicates.
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i - 1]!.session >= rows[i]!.session) throw new Error('Market rows must have unique, increasing sessions');
  }
  const history = rows.filter(row => row.session <= end);
  if (history.length === 0) throw new Error('No rows at or before end');
  const hasFrozenFlows = history.some(row => row.monthlyFlowCents !== undefined);
  if (options.frozenTargets && !isNasdaq15Config(options.config)) throw new Error('Frozen targets are exclusive to N15 research');
  const frozenTargets = new Map((options.frozenTargets ?? []).map(target => [target.session, target.weights] as const));
  for (const [, weights] of frozenTargets) validateWeights(weights);
  const snapshots = buildSnapshots(history, { warmup: options.warmup, asOf: `${end}T23:59:59.999Z` });
  const indexBySession = new Map(history.map((row, i) => [row.session, i]));
  const selected = snapshots.filter(snapshot => !options.start || snapshot.session >= options.start);
  if (selected.length === 0) throw new Error('No eligible sessions in requested window (check warmup and dates)');
  const first = selected[0]!.session;
  let state = options.initialState ? structuredClone(options.initialState) : initialState();
  if (state.lastProcessedSession && state.lastProcessedSession >= first) throw new Error('initialState must precede the replay window');
  // STRICT snapshots omit early sessions. Reconstruct their path using the same domain,
  // explicitly marked research snapshots, without opening positions or emitting live orders.
  const preceding = options.warmup === 'STRICT'
    ? buildSnapshots(history.filter(row => row.session < first), { warmup: 'RESEARCH_PERMISSIVE', asOf: `${end}T23:59:59.999Z` })
    : snapshots.filter(snapshot => snapshot.session < first);
  let controlTarget: WeightsBps = CONTROL;
  const controlDecision = (snapshot: MarketSnapshot): { target: WeightsBps; annual: boolean } => {
    if (!snapshot.isCompleteMonthEnd) return { target: controlTarget, annual: false };
    const index = indexBySession.get(snapshot.session)!;
    const nasdaqSma = index >= 199 ? sma(history.slice(index - 199, index + 1).map(row => row.nasdaqEur), 200) : Number.NaN;
    const worldAllowed = !Number.isFinite(snapshot.coreSma200Eur.WORLD) || snapshot.coreCloseEur.WORLD > snapshot.coreSma200Eur.WORLD;
    const nasdaqAllowed = !Number.isFinite(nasdaqSma) || history[index]!.nasdaqEur > nasdaqSma;
    const target = { WORLD: worldAllowed ? 5000 : 0, SP500: 0, NASDAQ: nasdaqAllowed ? 5000 : 0, CASH: (worldAllowed ? 0 : 5000) + (nasdaqAllowed ? 0 : 5000) };
    controlTarget = target;
    return { target, annual: snapshot.session.slice(5, 7) === '12' };
  };
  for (const snapshot of preceding) {
    if (!state.lastProcessedSession || snapshot.session > state.lastProcessedSession) state = decide(state, snapshot, configAt(snapshot.session)).state;
    controlDecision(snapshot);
  }
  const benchmarkAsset: RiskAsset | null = options.strategy === 'WORLD_BH' ? 'WORLD' : options.strategy === 'SP500_BH' ? 'SP500' : options.strategy === 'NASDAQ_BH' ? 'NASDAQ' : null;
  let target: WeightsBps = benchmarkAsset ? { ...ZERO, [benchmarkAsset]: 10000 } : options.strategy === 'CONTROL_50_50' ? controlTarget : state.lastTarget ?? WORLD;
  const units: Record<RiskAsset, number> = { WORLD: 0, SP500: 0, NASDAQ: 0 };
  let cash = 0;
  let moneyUnits = 0;
  let settlements: Settlement[] = [];
  let pendingSignal: PendingSignal | null = null;
  let purchase: Purchase | null = null;
  let currentIndex = indexBySession.get(first)!;
  let currentRow = history[currentIndex]!;
  let currentCashIndex = currentRow.cashIndexEur ?? 1;
  let currentPrices: Record<RiskAsset, number> = { WORLD: currentRow.worldEur, SP500: currentRow.sp500Eur, NASDAQ: currentRow.nasdaqEur };
  const nav: NavPoint[] = [];
  const signals: BacktestResult['signals'][number][] = [];
  const executions: BacktestResult['executions'][number][] = [];
  const frames: ReplayFrame[] = [];
  let totalCosts = 0;
  let turnover = 0;
  let contributionCount = 0;
  let previousMonth = first.slice(0, 7);
  let previousEquity = configAt(first).initialCapitalCents;
  let unitNav = 1;
  const exposures: Record<keyof PositionsCents, number> = { ...ZERO };
  const operationDates = new Set<string>();
  const transit = (): number => settlements.reduce((total, settlement) => total + settlement.amount, 0);
  const positions = (): PositionsCents => ({
    WORLD: Math.round(units.WORLD * currentPrices.WORLD * 100),
    SP500: Math.round(units.SP500 * currentPrices.SP500 * 100),
    NASDAQ: Math.round(units.NASDAQ * currentPrices.NASDAQ * 100),
    CASH: Math.round(cash + moneyUnits * currentCashIndex * 100),
  });
  const equity = (): number => sum(positions()) + transit();
  const fee = (amount: number): number => Number((BigInt(amount) * BigInt(options.execution.feeBps) + 5000n) / 10000n);
  const recordTrade = (asset: RiskAsset | 'CASH', side: 'BUY' | 'SELL', amount: number, cost: number, signalSession: string | null): void => {
    if (amount === 0) return;
    executions.push({ session: currentRow.session, signalSession, kind: `${side}:${asset}`, amountCents: amount, costCents: cost });
    totalCosts += cost;
    turnover += amount;
    operationDates.add(currentRow.session);
  };
  const buyMoney = (targetCents: number, signalSession: string | null, additive = false): void => {
    if (!isNasdaq15Config(configAt(currentRow.session)) || currentRow.cashIndexEur === undefined) return;
    const deficit = additive ? targetCents : Math.max(0, targetCents - moneyUnits * currentCashIndex * 100);
    const budget = Math.min(Math.round(deficit), cash);
    if (budget <= 0) return;
    let amount = Number(BigInt(budget) * 10000n / BigInt(10000 + options.execution.feeBps));
    while (amount > 0 && amount + fee(amount) > budget) amount--;
    while (amount + 1 + fee(amount + 1) <= budget) amount++;
    const cost = fee(amount);
    cash -= amount + cost;
    moneyUnits += amount / (currentCashIndex * 100);
    recordTrade('CASH', 'BUY', amount, cost, signalSession);
  };
  const sellMoney = (targetCents: number, signalSession: string | null): number => {
    if (!isNasdaq15Config(configAt(currentRow.session)) || currentRow.cashIndexEur === undefined) return 0;
    const amount = Math.max(0, Math.round(moneyUnits * currentCashIndex * 100 - targetCents));
    if (amount === 0) return 0;
    const cost = fee(amount);
    moneyUnits = Math.max(0, moneyUnits - amount / (currentCashIndex * 100));
    recordTrade('CASH', 'SELL', amount, cost, signalSession);
    return amount - cost;
  };
  const buyBudgets = (budgets: PositionsCents, signalSession: string | null): void => {
    for (const asset of RISK) {
      const budget = Math.min(budgets[asset], cash);
      if (budget <= 0) continue;
      let amount = Number(BigInt(budget) * 10000n / BigInt(10000 + options.execution.feeBps));
      while (amount > 0 && amount + fee(amount) > budget) amount--;
      while (amount + 1 + fee(amount + 1) <= budget) amount++;
      const cost = fee(amount);
      cash -= amount + cost;
      units[asset] += amount / (currentPrices[asset] * 100);
      recordTrade(asset, 'BUY', amount, cost, signalSession);
    }
    if (isNasdaq15Config(configAt(currentRow.session))) buyMoney(budgets.CASH, signalSession, true);
  };
  const buyToTarget = (weights: WeightsBps, signalSession: string | null): void => {
    const actual = positions();
    const desired = allocateCents(equity(), weights);
    const n15 = isNasdaq15Config(configAt(currentRow.session));
    const deficits: PositionsCents = {
      WORLD: Math.max(0, desired.WORLD - actual.WORLD),
      SP500: Math.max(0, desired.SP500 - actual.SP500),
      NASDAQ: Math.max(0, desired.NASDAQ - actual.NASDAQ),
      CASH: n15 ? Math.max(0, Math.round(desired.CASH - moneyUnits * currentCashIndex * 100)) : 0,
    };
    const budget = Math.min(sum(deficits), n15 ? cash : Math.max(0, cash - desired.CASH));
    if (budget > 0 && sum(deficits) > 0) {
      const budgets = { ...ZERO };
      const total = BigInt(sum(deficits));
      const ranked = ASSETS.map((asset, index) => {
        const product = BigInt(budget) * BigInt(deficits[asset]);
        budgets[asset] = Number(product / total);
        return { asset, index, remainder: product % total };
      }).sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : a.index - b.index);
      for (let rest = budget - sum(budgets), i = 0; rest > 0; rest--, i++) budgets[ranked[i % ranked.length]!.asset]++;
      buyBudgets(budgets, signalSession);
    }
  };
  const rebalance = (order: PendingSignal): void => {
    const desired = allocateCents(equity(), order.target);
    const actual = positions();
    let proceeds = 0;
    for (const asset of RISK) {
      const amount = Math.max(0, actual[asset] - desired[asset]);
      if (amount === 0) continue;
      const cost = fee(amount);
      units[asset] = amount === actual[asset] ? 0 : Math.max(0, units[asset] - amount / (currentPrices[asset] * 100));
      proceeds += amount - cost;
      recordTrade(asset, 'SELL', amount, cost, order.signalSession);
    }
    if (isNasdaq15Config(configAt(currentRow.session))) proceeds += sellMoney(desired.CASH, order.signalSession);
    if (g === 0) {
      cash += proceeds;
      buyToTarget(order.target, order.signalSession);
    } else {
      if (proceeds > 0) settlements.push({ amount: proceeds, due: currentIndex + g });
      const latestSettlement = settlements.reduce((latest, item) => Math.max(latest, item.due), currentIndex + g);
      purchase = { kind: 'REBALANCE', signalSession: order.signalSession, target: order.target, due: latestSettlement, allocation: null };
    }
    executions.push({ session: currentRow.session, signalSession: order.signalSession, kind: 'REBALANCE', amountCents: equity(), costCents: 0 });
  };
  const snapshotSimulation = (): SimulationState => ({
    asOf: currentRow.session, units: { WORLD: String(units.WORLD), SP500: String(units.SP500), NASDAQ: String(units.NASDAQ) }, cashCents: cash, moneyUnits: String(moneyUnits), transitCents: transit(), target: { ...target },
    pendingSignal: pendingSignal ? { signalSession: pendingSignal.signalSession, target: { ...pendingSignal.target }, remainingSessions: pendingSignal.due - currentIndex } : null,
    pendingPurchases: purchase ? [{ kind: purchase.kind, signalSession: purchase.signalSession, target: { ...purchase.target }, dueSession: history[purchase.due]?.session ?? null, remainingSessions: purchase.due - currentIndex, allocationCents: purchase.allocation ? { ...purchase.allocation } : null }] : [],
    settlements: settlements.map(item => ({ amountCents: item.amount, remainingSessions: item.due - currentIndex })),
  });
  // N15 opens at the computed frozen allocation, not at the legacy WORLD-only placeholder.
  if (!benchmarkAsset && options.strategy !== 'CONTROL_50_50' && isNasdaq15Config(configAt(first))) target = frozenTargets.get(first) ?? decide(state, selected[0]!, configAt(first)).target;
  // Common fee-free opening. A new signal at this first close still waits until t+1.
  const opening = allocateCents(previousEquity, target);
  cash = opening.CASH;
  for (const asset of RISK) units[asset] = opening[asset] / (currentPrices[asset] * 100);
  if (isNasdaq15Config(configAt(first))) buyMoney(opening.CASH, null);

  for (const snapshot of selected) {
    currentIndex = indexBySession.get(snapshot.session)!;
    currentRow = history[currentIndex]!;
    currentPrices = { WORLD: currentRow.worldEur, SP500: currentRow.sp500Eur, NASDAQ: currentRow.nasdaqEur };
    currentCashIndex = currentRow.cashIndexEur ?? 1;
    const config = configAt(snapshot.session);
    let externalFlow = 0;
    const month = snapshot.session.slice(0, 7);
    const frozenFlow = hasFrozenFlows ? currentRow.monthlyFlowCents ?? 0 : month !== previousMonth ? config.monthlyContributionCents : 0;
    if (options.strategy !== 'V3_NO_FLOWS' && frozenFlow > 0) {
      externalFlow = frozenFlow;
      cash += externalFlow;
      contributionCount++;
      executions.push({ session: snapshot.session, signalSession: null, kind: 'CONTRIBUTION', amountCents: externalFlow, costCents: 0 });
    }
    previousMonth = month;
    const matured = settlements.filter(item => item.due <= currentIndex);
    cash += matured.reduce((total, item) => total + item.amount, 0);
    settlements = settlements.filter(item => item.due > currentIndex);
    let executedRebalance = false;
    if (pendingSignal && pendingSignal.due <= currentIndex) {
      const order = pendingSignal;
      pendingSignal = null;
      purchase = null;
      rebalance(order);
      executedRebalance = true;
    } else if (purchase && purchase.due <= currentIndex) {
      const order = purchase;
      purchase = null;
      if (order.kind === 'REBALANCE') buyToTarget(order.target, order.signalSession);
      else if (options.strategy === 'V3_SMART') {
        // A flow's spending ceiling survives transit, not its stale receipt-day deficits.
        const allocation = calculateSmartContribution(Math.min(sum(order.allocation!), cash), positions(), order.target);
        buyBudgets(allocation, null);
      } else buyBudgets(order.allocation!, null);
      executedRebalance = order.kind === 'REBALANCE';
    }
    const domainDecision = decide(state, snapshot, config);
    const frozenTarget = frozenTargets.get(snapshot.session);
    if (frozenTarget) domainDecision.target = { ...frozenTarget };
    state = domainDecision.state;
    let nextTarget = domainDecision.target;
    let changed = isNasdaq15Config(config)
      ? ASSETS.some(asset => domainDecision.target[asset] !== target[asset])
      : domainDecision.changed;
    let reasons = [...domainDecision.reasonCodes];
    if (benchmarkAsset) { nextTarget = target; changed = false; reasons = []; }
    else if (options.strategy === 'CONTROL_50_50') {
      const control = controlDecision(snapshot);
      nextTarget = control.target;
      changed = ASSETS.some(asset => target[asset] !== nextTarget[asset]) || control.annual;
      reasons = control.annual ? ['CONTROL_ANNUAL_REBALANCE'] : ['CONTROL_MONTHLY_GATE_CHANGE'];
    }
    if (changed && isNasdaq15Config(config) && (pendingSignal || purchase || settlements.length > 0)) {
      // N15 never replaces an active destination: newer signals wait for liquidation.
      nextTarget = target;
      changed = false;
      reasons = ['N15_EXECUTION_IN_PROGRESS_SIGNAL_DEFERRED'];
    }
    if (changed) {
      target = nextTarget;
      signals.push({ session: snapshot.session, target: { ...target }, reasonCodes: reasons });
      if (purchase) executions.push({ session: snapshot.session, signalSession: snapshot.session, kind: 'REPLACE_PENDING_PURCHASE', amountCents: 0, costCents: 0 });
      purchase = null; // Existing settlements remain in transit until their original maturity.
      pendingSignal = { signalSession: snapshot.session, target: { ...target }, due: currentIndex + 1 };
    }
    if (externalFlow > 0 && !changed && !executedRebalance && !purchase && !pendingSignal) {
      const allocation = options.strategy === 'V3_SIMPLE_75' || isNasdaq15Config(config) && !isNasdaq15Dca100Config(config)
        ? calculateContribution(externalFlow, target, config.contributionRiskCapBps)
        : options.strategy === 'V3_SMART'
          ? calculateSmartContribution(externalFlow, positions(), target)
          : calculateContribution(externalFlow, target, 10000);
      if (g === 0) buyBudgets(allocation, null);
      else {
        const budget = sum(allocation) - allocation.CASH;
        // N15 applies the additional transfer gap to rebalancing, not to ordinary new money.
        const lag = isNasdaq15Config(config) ? 1 : g;
        if (budget > 0) {
          cash -= budget;
          settlements.push({ amount: budget, due: currentIndex + lag });
        }
        if (budget > 0 || options.strategy === 'V3_SMART') {
          purchase = { kind: 'CONTRIBUTION', signalSession: null, target: { ...target }, due: currentIndex + lag, allocation };
        }
      }
    }
    const dailyEquity = equity();
    if (!Number.isSafeInteger(dailyEquity) || dailyEquity <= 0 || cash < 0 || !Number.isFinite(moneyUnits) || moneyUnits < 0 || RISK.some(asset => !Number.isFinite(units[asset]) || units[asset] < 0)) throw new Error(`Invalid simulation accounting at ${snapshot.session}`);
    if (nav.length > 0) unitNav *= (dailyEquity - externalFlow) / previousEquity;
    const point: NavPoint = { session: snapshot.session, equityCents: dailyEquity, externalFlowCents: externalFlow, nav: unitNav, positions: positions(), transitCents: transit() };
    nav.push(point);
    previousEquity = dailyEquity;
    for (const asset of ASSETS) exposures[asset] += (point.positions[asset] + (asset === 'CASH' ? point.transitCents : 0)) / dailyEquity;
    const decision: Decision = { ...domainDecision, target: { ...target }, changed, reasonCodes: reasons };
    frames.push({ session: snapshot.session, snapshot, decision, computedTarget: { ...domainDecision.target }, simulationState: snapshotSimulation(), configHash: configHash(config) });
  }
  const averageExposure = deficitWeights(exposures);
  const warnings = [
    ...(history.some(row => row.synthetic) ? ['SYNTHETIC DEVELOPMENT DATA: invented prices; not historical evidence or an investment forecast.'] : []),
    ...(options.warmup === 'RESEARCH_PERMISSIVE' ? ['RESEARCH_PERMISSIVE: historical warmup permits unavailable trend/covariance; not production-ready signals.'] : []),
    'Published reference figures are retrospective research; matching rounded results does not independently establish identical series, FX or the pre-2001 World proxy.',
    'The 50/50 control rebalances after December month-end and whenever a monthly gate changes. Benchmarks receive the same monthly flows except V3_NO_FLOWS.',
    ...(pendingSignal || purchase || settlements.length ? ['Window ends with pending execution or settlement; terminal equity includes transit once and does not assume liquidation.'] : []),
  ];
  return {
    strategy: options.strategy === 'V3_N15_FROZEN_20261210' ? 'V3_N15' : options.strategy, configHash: configHash(configAt(first)), sourceRevisions: [...new Set(history.map(row => `${row.source}:${row.sourceRevision}`))].sort(),
    execution: { ...options.execution }, warmup: options.warmup, configuration: configAt(first), configSchedule: schedule,
    synthetic: history.some(row => row.synthetic), sessions: nav.length, contributionCount, signalCount: signals.length,
    nav, metrics: calculateMetrics(nav), finalState: state, signals, executions, totalCostsCents: totalCosts, turnoverCents: turnover,
    averageExposure, warnings, simulationState: snapshotSimulation(), frames, daysWithOperations: operationDates.size,
    averageOpportunityReserveCents: 0, maximumOpportunityReserveCents: 0,
  };
}

// Convert positive amounts to basis points by largest remainder, with ASSETS tie order.
function deficitWeights(values: PositionsCents): WeightsBps {
  const total = sum(values);
  if (total <= 0) return { ...ZERO, CASH: 10000 };
  const result = { ...ZERO };
  const ranked = ASSETS.map((asset, index) => {
    const raw = values[asset] / total * 10000;
    result[asset] = Math.floor(raw);
    return { asset, index, fraction: raw - Math.floor(raw) };
  }).sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let rest = 10000 - sum(result), i = 0; rest > 0; rest--, i++) result[ranked[i % ranked.length]!.asset]++;
  return result;
}

export function compareStrategies(rows: readonly MarketRow[], options: Omit<ReplayOptions, 'strategy'>): SimulationReplayResult[] {
  return COMPARISON_STRATEGIES.map(strategy => replay(rows, {
    ...options,
    strategy,
    config: strategy === 'V3_N15'
      ? createStrategyConfig('V3_N15', options.config.initialCapitalCents, options.config.monthlyContributionCents)
      : options.config,
  }));
}
