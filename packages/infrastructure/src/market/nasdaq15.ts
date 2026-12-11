import { sha256 } from '@stable-funds/domain';
import type { MarketRow, WeightsBps } from '@stable-funds/contracts';
import { validateMarketRows } from './dataset.js';

export const NASDAQ15_ARCHIVE_SHA256 = '11bb21bb47b1d465fb931ca06d81e5378986d58a75399bc91fba610c49005539';
export const NASDAQ15_INPUT_SHA256 = '6e7ef1e6a65d9581db4ae416ca75eb25d71263a067bc8af4b3f40e2e1a184cad';

export interface Nasdaq15Target { session: string; weights: WeightsBps }
export interface Nasdaq15ResearchDataset {
  schemaVersion: 'V3_N15_RESEARCH_V1';
  sourceArchiveSha256: typeof NASDAQ15_ARCHIVE_SHA256;
  sourceInputSha256: typeof NASDAQ15_INPUT_SHA256;
  synthetic: false;
  asOf: string;
  initialAthUsd: 0;
  monthlyContributionCents: 40000;
  rows: MarketRow[];
  expectedTargets: Nasdaq15Target[];
}

function line(text: string): string[] {
  const cells: string[] = [];
  let value = '', quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { value += '"'; index++; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) { cells.push(value); value = ''; }
    else value += char;
  }
  cells.push(value);
  return cells;
}

function numeric(value: string | undefined, column: string, row: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid ${column} at input row ${row}`);
  return parsed;
}
function bool(value: string | undefined, column: string): boolean {
  if (value !== 'True' && value !== 'False') throw new Error(`Invalid ${column} boolean in frozen input`);
  return value === 'True';
}

/** Parses only the supplied frozen research input; it is never a production market-data fallback. */
export function parseNasdaq15Input(csv: string, archiveSha256: string): Nasdaq15ResearchDataset {
  if (archiveSha256 !== NASDAQ15_ARCHIVE_SHA256) throw new Error('Unexpected V3_N15 archive hash');
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(value => value.trim().length > 0);
  const headers = line(lines.shift() ?? '');
  const required = ['', 'World', 'Nasdaq', 'SP500', 'NDX', 'Money', 'target_world', 'target_nasdaq', 'target_sp500', 'target_unused', 'target_money', 'month_end', 'monthly_flow'];
  if (JSON.stringify(headers) !== JSON.stringify(required)) throw new Error('Unexpected V3_N15 input.csv columns');
  const rows: MarketRow[] = [];
  const expectedTargets: Nasdaq15Target[] = [];
  const revision = `V3_N15_INPUT:${sha256(csv)}`;
  if (revision !== `V3_N15_INPUT:${NASDAQ15_INPUT_SHA256}`) throw new Error('input.csv does not match the frozen audit hash');
  for (let index = 0; index < lines.length; index++) {
    const values = line(lines[index]!);
    if (values.length !== headers.length) throw new Error(`Wrong column count at input row ${index + 2}`);
    const session = values[0]!;
    const monthly = bool(values[12], 'monthly_flow');
    // The frozen input supplies the target; month-end is still recomputed from the NYSE calendar.
    bool(values[11], 'month_end');
    rows.push({
      session,
      ndxCloseUsd: numeric(values[4], 'NDX', index + 2),
      worldEur: numeric(values[1], 'World', index + 2),
      nasdaqEur: numeric(values[2], 'Nasdaq', index + 2),
      sp500Eur: numeric(values[3], 'SP500', index + 2),
      cashIndexEur: numeric(values[5], 'Money', index + 2),
      ...(monthly ? { monthlyFlowCents: 40000 } : {}),
      source: 'V3_NASDAQ15_FROZEN_AUDIT_PACKAGE',
      sourceRevision: revision,
      fetchedAt: `${session}T23:59:59.999Z`,
      complete: true,
      synthetic: false,
    });
    expectedTargets.push({ session, weights: {
      WORLD: Math.round(numeric(values[6], 'target_world', index + 2) * 10000),
      SP500: Math.round(numeric(values[8], 'target_sp500', index + 2) * 10000),
      NASDAQ: Math.round(numeric(values[7], 'target_nasdaq', index + 2) * 10000),
      CASH: Math.round(numeric(values[10], 'target_money', index + 2) * 10000),
    } });
    if (numeric(values[9], 'target_unused', index + 2) !== 0) throw new Error('Unexpected frozen unused target');
  }
  const asOf = `${rows.at(-1)!.session}T23:59:59.999Z`;
  validateMarketRows(rows, asOf);
  return {
    schemaVersion: 'V3_N15_RESEARCH_V1', sourceArchiveSha256: NASDAQ15_ARCHIVE_SHA256,
    sourceInputSha256: NASDAQ15_INPUT_SHA256, synthetic: false, asOf, initialAthUsd: 0,
    monthlyContributionCents: 40000, rows, expectedTargets,
  };
}

export function parseNasdaq15Dataset(value: unknown): Nasdaq15ResearchDataset {
  if (!value || typeof value !== 'object') throw new Error('Invalid V3_N15 research dataset');
  const data = value as Nasdaq15ResearchDataset;
  if (data.schemaVersion !== 'V3_N15_RESEARCH_V1' || data.sourceArchiveSha256 !== NASDAQ15_ARCHIVE_SHA256 || data.sourceInputSha256 !== NASDAQ15_INPUT_SHA256 || data.synthetic !== false || data.initialAthUsd !== 0 || data.monthlyContributionCents !== 40000 || !Array.isArray(data.rows) || !Array.isArray(data.expectedTargets) || data.rows.length !== data.expectedTargets.length) throw new Error('Invalid V3_N15 research metadata');
  validateMarketRows(data.rows, data.asOf);
  for (let index = 0; index < data.rows.length; index++) {
    if (data.rows[index]!.session !== data.expectedTargets[index]!.session) throw new Error('Frozen target/session mismatch');
    const weights = data.expectedTargets[index]!.weights;
    if (Object.values(weights).reduce((sum, weight) => sum + weight, 0) !== 10000 || Object.values(weights).some(weight => !Number.isSafeInteger(weight) || weight < 0)) throw new Error('Invalid frozen target weights');
  }
  return data;
}

export function exportNasdaq15Dataset(data: Nasdaq15ResearchDataset): string {
  return JSON.stringify(parseNasdaq15Dataset(data), null, 2) + '\n';
}
