import { ASSETS, type BacktestResult } from '@stable-funds/contracts';
import type { SimulationReplayResult } from './simulation.js';

export interface ReferenceCheck {
  name: string;
  expected: number | string | null;
  actual: number | string | null;
  difference: number | null;
  status: 'MATCH' | 'DISCREPANCY' | 'NOT_COMPARABLE';
}
export interface ReferenceAudit {
  comparable: boolean;
  checks: readonly ReferenceCheck[];
  warnings: readonly string[];
}

/** Published research is a comparison target, never a substitute for missing prices. */
export function auditReferences(result: SimulationReplayResult): ReferenceAudit {
  const first = result.nav[0]?.session ?? null;
  const last = result.nav[result.nav.length - 1]?.session ?? null;
  const completeWindow = first === '1999-03-10' && last === '2026-12-08';
  const recentWindow = first === '2016-12-09' && last === '2026-12-08';
  const hasFlows = result.strategy !== 'V3_NO_FLOWS';
  const configurationMatches = result.configuration.initialCapitalCents === 500000 && (!hasFlows || result.configuration.monthlyContributionCents === 15000)
    && (result.configSchedule?.every(item => item.config.initialCapitalCents === 500000 && item.config.monthlyContributionCents === 15000) ?? true);
  const sameDates = completeWindow || recentWindow;
  const preliminarilyComparable = !result.synthetic && sameDates && configurationMatches;
  const checks: ReferenceCheck[] = [];
  const check = (name: string, expected: number | string | null, actual: number | string | null, comparable: boolean, tolerance = 0): void => {
    const difference = typeof actual === 'number' && typeof expected === 'number' ? actual - expected : null;
    checks.push({ name, expected, actual, difference, status: !comparable || expected === null ? 'NOT_COMPARABLE' : (difference !== null ? Math.abs(difference) <= tolerance : actual === expected) ? 'MATCH' : 'DISCREPANCY' });
  };
  check('start', completeWindow ? '1999-03-10' : recentWindow ? '2016-12-09' : '1999-03-10', first, !result.synthetic);
  check('end', '2026-12-08', last, !result.synthetic);
  if (!recentWindow) check('commonSessions', 6981, result.sessions, preliminarilyComparable);
  check('contributionCount', hasFlows ? (recentWindow ? 120 : 333) : 0, result.contributionCount, preliminarilyComparable);
  check('contributedCents', hasFlows ? (recentWindow ? 2300000 : 5495000) : 500000, result.metrics.contributedCents, preliminarilyComparable);
  const sameSessions = recentWindow || result.sessions === 6981;
  const sameFlows = result.contributionCount === (hasFlows ? (recentWindow ? 120 : 333) : 0)
    && result.metrics.contributedCents === (hasFlows ? (recentWindow ? 2300000 : 5495000) : 500000);
  const execution = result.execution.additionalTransitSessions === 0 ? 'ideal' : result.execution.additionalTransitSessions === 4 && result.execution.feeBps === 10 ? 'stress4' : null;
  const fullReferences: Partial<Record<BacktestResult['strategy'], { ideal: number; stress4?: number }>> = {
    V3_SIMPLE_75: { ideal: 55252100, stress4: 45117900 },
    V3_SMART: { ideal: 55733100, stress4: 45532500 },
    V3_NO_FLOWS: { ideal: 9915800 },
    WORLD_BH: { ideal: 25872200, stress4: 25836600 },
    SP500_BH: { ideal: 36508500, stress4: 36446200 },
    NASDAQ_BH: { ideal: 67715800, stress4: 67596700 },
  };
  const recentReferences: Partial<Record<BacktestResult['strategy'], { ideal: number; stress4?: number }>> = {
    V3_SIMPLE_75: { ideal: 6657900, stress4: 6376000 },
    V3_SMART: { ideal: 6668500, stress4: 6380700 },
    WORLD_BH: { ideal: 5045600 }, SP500_BH: { ideal: 5708000 }, NASDAQ_BH: { ideal: 7523800 },
  };
  const reference = (recentWindow ? recentReferences : fullReferences)[result.strategy];
  const expectedFinal = execution && reference ? reference[execution] ?? null : null;
  const comparable = preliminarilyComparable && sameSessions && sameFlows && expectedFinal !== null;
  // Source figures are rounded to EUR; a one-euro tolerance is not calibration.
  check('finalEquityCents', expectedFinal, result.metrics.finalEquityCents, comparable, 100);
  return {
    comparable,
    checks,
    warnings: [
      'Reference values are published retrospective research, not independently verified returns or forecasts.',
      'Matching counts, dates and rounded results does not establish that adjusted series, FX, revisions or the pre-2001 World proxy are identical.',
      'If different, audit dates, adjusted series, FX, calendar, warmup, frozen monthly covariance, event order and fees. Never tune frozen parameters to force a match.',
      ...(result.synthetic ? ['NOT_COMPARABLE: synthetic development prices are not the historical research dataset.'] : []),
      ...(!configurationMatches ? ['NOT_COMPARABLE: initial capital, contribution amount or historical configuration schedule differs.'] : []),
      ...(!sameDates ? ['NOT_COMPARABLE: the selected window differs from the published research windows.'] : []),
      ...(execution === null ? ['No published terminal-equity reference for this transit model; no value has been invented.'] : []),
      ...(expectedFinal === null ? ['No matching published terminal-equity reference for this strategy/window/execution.'] : []),
    ],
  };
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function exportBacktestCsv(result: BacktestResult): string {
  const header = ['strategy', 'synthetic', 'config_hash', 'source_revisions', 'session', 'equity_cents', 'external_flow_cents', 'nav', ...ASSETS.map(asset => `${asset.toLowerCase()}_cents`), 'transit_cents'];
  const rows = result.nav.map(point => [result.strategy, result.synthetic, result.configHash, result.sourceRevisions, point.session, point.equityCents, point.externalFlowCents, point.nav, ...ASSETS.map(asset => point.positions[asset]), point.transitCents]);
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function exportExecutionsCsv(result: BacktestResult): string {
  const header = ['strategy', 'synthetic', 'session', 'signal_session', 'kind', 'amount_cents', 'cost_cents'];
  const rows = result.executions.map(item => [result.strategy, result.synthetic, item.session, item.signalSession, item.kind, item.amountCents, item.costCents]);
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function exportBacktestJson(result: SimulationReplayResult): string {
  return JSON.stringify({ schemaVersion: 1, mode: 'PAPER_SIMULATION', result, referenceAudit: auditReferences(result) }, null, 2) + '\n';
}

export function exportComparisonCsv(results: readonly BacktestResult[]): string {
  const header = ['strategy', 'synthetic', 'sessions', 'contributions', 'contributed_cents', 'final_equity_cents', 'profit_cents', 'twr', 'annualized_twr', 'xirr', 'volatility', 'max_drawdown', 'sharpe', 'sortino', 'calmar', 'cost_cents', 'turnover_cents', 'warnings'];
  const rows = results.map(result => [result.strategy, result.synthetic, result.sessions, result.contributionCount, result.metrics.contributedCents, result.metrics.finalEquityCents, result.metrics.profitCents, result.metrics.twr, result.metrics.annualizedTwr, result.metrics.xirr, result.metrics.volatility, result.metrics.maxDrawdown, result.metrics.sharpe, result.metrics.sortino, result.metrics.calmar, result.totalCostsCents, result.turnoverCents, result.warnings]);
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
