import type { NavPoint, CashFlow, Metrics } from '@stable-funds/contracts';
import { assertMoney, assertSession } from './money.js';

const DAY = 86400000;
function time(session: string): number { assertSession(session); return Date.parse(`${session}T00:00:00Z`); }
function sampleVariance(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  let mean = 0;
  let sum = 0;
  let count = 0;
  for (const value of values) {
    count++;
    const delta = value - mean;
    mean += delta / count;
    sum += delta * (value - mean);
  }
  const variance = Math.max(0, sum / (count - 1));
  if (!Number.isFinite(variance)) throw new RangeError('Return variance overflow');
  return variance;
}
function drawdown(points: readonly NavPoint[]): { max: number; peak: string | null; trough: string | null; recovery: string | null } {
  let peakNav = points[0]!.nav;
  let peakSession = points[0]!.session;
  let max = 0;
  let peak: string | null = null;
  let trough: string | null = null;
  let recovery: string | null = null;
  let recoveryLevel = peakNav;
  for (const point of points) {
    if (point.nav >= peakNav) { peakNav = point.nav; peakSession = point.session; }
    const dd = point.nav / peakNav - 1;
    if (dd < max) {
      max = dd; peak = peakSession; trough = point.session; recovery = null; recoveryLevel = peakNav;
    } else if (trough !== null && recovery === null && point.session > trough && point.nav >= recoveryLevel) recovery = point.session;
  }
  return { max, peak, trough, recovery };
}

type Term = { t: number; c: number };
// Log-sum-exp scaling avoids overflow near -100% rates and long horizons.
function exponentialValue(terms: readonly Term[], x: number): number {
  let max = -Infinity;
  for (const term of terms) max = Math.max(max, Math.log(Math.abs(term.c)) - term.t * x);
  let value = 0;
  for (const term of terms) value += Math.sign(term.c) * Math.exp(Math.log(Math.abs(term.c)) - term.t * x - max);
  return value;
}
function bisect(terms: readonly Term[], left: number, right: number): number {
  const signLeft = Math.sign(exponentialValue(terms, left));
  for (let i = 0; i < 160; i++) {
    const middle = (left + right) / 2;
    const value = exponentialValue(terms, middle);
    if (value === 0 || right - left < 1e-13 * Math.max(1, Math.abs(middle))) return middle;
    if (Math.sign(value) === signLeft) left = middle;
    else right = middle;
  }
  return (left + right) / 2;
}
/** Derivative recursion isolates real roots; numerically unresolved tangencies remain unavailable. */
function exponentialRoots(input: readonly Term[]): number[] {
  if (input.length < 2) return [];
  const origin = input[0]!.t;
  const scale = Math.max(...input.map(term => Math.abs(term.c)));
  const terms = input.map(term => ({ t: term.t - origin, c: term.c / scale }));
  const signs = terms.reduce((count, term, i) => count + (i > 0 && Math.sign(term.c) !== Math.sign(terms[i - 1]!.c) ? 1 : 0), 0);
  if (signs === 0) return [];
  // Beyond representable XIRR rates still search to identify ambiguous cash flows.
  const bound = 1e6;
  let critical: number[] = [];
  if (signs > 1) critical = exponentialRoots(terms.slice(1).map(term => ({ t: term.t, c: -term.t * term.c })));
  if (critical.some(point => !Number.isFinite(point) || Math.abs(exponentialValue(terms, point)) < 1e-11)) return [NaN];
  const boundaries = [-bound, ...critical, bound];
  const roots: number[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const left = boundaries[i - 1]!;
    const right = boundaries[i]!;
    const fLeft = exponentialValue(terms, left);
    const fRight = exponentialValue(terms, right);
    if (Math.sign(fLeft) !== Math.sign(fRight)) roots.push(bisect(terms, left, right));
  }
  return roots.sort((a, b) => a - b);
}
function xirr(flows: readonly CashFlow[], first: NavPoint, last: NavPoint): number | null {
  const elapsedDays = (time(last.session) - time(first.session)) / DAY;
  // Production does not annualize a personal return before a comparable full year.
  if (elapsedDays < 365.25) return null;
  const grouped = new Map<string, number>();
  grouped.set(first.session, -first.equityCents);
  for (const flow of flows) {
    const amount = (grouped.get(flow.session) ?? 0) - flow.amountCents;
    if (!Number.isSafeInteger(amount)) throw new RangeError('Unsafe same-day investor cash flow');
    grouped.set(flow.session, amount);
  }
  const terminal = (grouped.get(last.session) ?? 0) + last.equityCents;
  if (!Number.isSafeInteger(terminal)) throw new RangeError('Unsafe terminal investor cash flow');
  grouped.set(last.session, terminal);
  const terms = [...grouped].sort(([a], [b]) => a.localeCompare(b)).filter(([, amount]) => amount !== 0).map(([session, c]) => ({ t: (time(session) - time(first.session)) / DAY / 365, c }));
  if (terms.length < 2 || !terms.some(term => term.c < 0) || !terms.some(term => term.c > 0)) return null;
  const roots = exponentialRoots(terms);
  if (roots.length !== 1) return null;
  const result = Math.expm1(roots[0]!);
  return Number.isFinite(result) && result > -1 ? result : null;
}

/** NAV is supplied at full precision by the unitized ledger; amounts are not used to reconstruct rounded returns. */
export function calculateMetrics(navSeries: readonly NavPoint[], externalCashFlows?: readonly CashFlow[]): Metrics {
  const points = [...navSeries].sort((a, b) => a.session.localeCompare(b.session));
  const empty: Metrics = {
    initialCapitalCents: 0, contributedCents: 0, finalEquityCents: 0, profitCents: 0,
    twr: null, annualizedTwr: null, xirr: null, volatility: null, maxDrawdown: null,
    sharpe: null, sortino: null, calmar: null, peakDate: null, troughDate: null, recoveryDate: null, annual: [],
  };
  if (points.length === 0) {
    if (externalCashFlows?.length) throw new RangeError('Cash flows require NAV observations');
    return empty;
  }
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    assertSession(point.session);
    assertMoney(point.equityCents, 'equity');
    if (!Number.isSafeInteger(point.externalFlowCents)) throw new RangeError('Invalid external flow');
    if (!Number.isFinite(point.nav) || point.nav <= 0) throw new RangeError('NAV must be positive finite');
    if (i > 0 && point.session === points[i - 1]!.session) throw new RangeError('Duplicate NAV session');
  }
  const first = points[0]!;
  const last = points[points.length - 1]!;
  // The initial observation is already the funded baseline, not a second investor contribution.
  const rawFlows = externalCashFlows ?? points.slice(1).filter(point => point.externalFlowCents !== 0).map(point => ({ session: point.session, amountCents: point.externalFlowCents }));
  const flows = rawFlows.filter(flow => {
    assertSession(flow.session);
    if (!Number.isSafeInteger(flow.amountCents)) throw new RangeError('Invalid external cash flow');
    if (flow.session < first.session || flow.session > last.session) throw new RangeError('Cash flow outside NAV window');
    return flow.session !== first.session;
  });
  let contributed = first.equityCents;
  for (const flow of flows) {
    contributed += flow.amountCents;
    if (!Number.isSafeInteger(contributed)) throw new RangeError('Unsafe contributed capital');
  }
  const profit = last.equityCents - contributed;
  if (!Number.isSafeInteger(profit)) throw new RangeError('Unsafe profit');
  const returns = points.slice(1).map((point, i) => point.nav / points[i]!.nav - 1);
  if (returns.some(value => !Number.isFinite(value))) throw new RangeError('NAV return overflow');
  const totalReturn = last.nav / first.nav - 1;
  if (!Number.isFinite(totalReturn)) throw new RangeError('TWR overflow');
  const days = (time(last.session) - time(first.session)) / DAY;
  const annualized = days >= 365.25 ? Math.expm1(Math.log(last.nav / first.nav) * 365.25 / days) : null;
  const variance = sampleVariance(returns);
  const volatility = variance === null ? null : Math.sqrt(variance * 252);
  const mean = returns.length ? returns.reduce((sum, value) => sum + value / returns.length, 0) : null;
  const downside = returns.length >= 2 ? Math.sqrt(returns.reduce((sum, value) => sum + Math.min(0, value) ** 2, 0) / returns.length * 252) : null;
  if (volatility !== null && !Number.isFinite(volatility)) throw new RangeError('Annualized volatility overflow');
  const dd = drawdown(points);
  const annual: { year: number; return: number; volatility: number | null; maxDrawdown: number }[] = [];
  for (const year of [...new Set(points.map(point => Number(point.session.slice(0, 4))))]) {
    const indices = points.map((point, index) => ({ point, index })).filter(({ point }) => Number(point.session.slice(0, 4)) === year);
    const startIndex = indices[0]!.index;
    const endIndex = indices[indices.length - 1]!.index;
    const baseline = Math.max(0, startIndex - 1);
    if (baseline === endIndex) continue;
    const yearReturns = returns.slice(baseline, endIndex);
    const yearVariance = sampleVariance(yearReturns);
    annual.push({ year, return: points[endIndex]!.nav / points[baseline]!.nav - 1, volatility: yearVariance === null ? null : Math.sqrt(yearVariance * 252), maxDrawdown: drawdown(points.slice(baseline, endIndex + 1)).max });
  }
  return {
    initialCapitalCents: first.equityCents, contributedCents: contributed, finalEquityCents: last.equityCents, profitCents: profit,
    twr: returns.length ? totalReturn : null, annualizedTwr: annualized, xirr: xirr(flows, first, last),
    volatility, maxDrawdown: points.length > 1 ? dd.max : null,
    sharpe: volatility !== null && volatility > 0 && mean !== null ? mean / volatility * 252 : null,
    sortino: downside !== null && downside > 0 && mean !== null ? mean / downside * 252 : null,
    calmar: annualized !== null && dd.max < 0 ? annualized / -dd.max : null,
    peakDate: dd.peak, troughDate: dd.trough, recoveryDate: dd.recovery, annual,
  };
}
