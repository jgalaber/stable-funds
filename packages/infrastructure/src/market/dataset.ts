import type { MarketRow, PriceObservation } from '@stable-funds/contracts';
import { CALENDAR_REVISION, isFinalClose, isNyseSession, parseAsOf, parseSession } from './calendar.js';
import { sha256, type SourceProvenance } from './http.js';
import { parseFred, parseMsci, parseYahoo, type NdxCrosscheck, type ProviderResult } from './providers.js';

export interface DatasetSource extends SourceProvenance { rawBody?: string }

export interface MarketDataset {
  schemaVersion: 1; createdAt: string; asOf: string; calendarRevision: string;
  synthetic: boolean; fxMethod: 'MSCI_WORLD_PRICE_EUR_DIV_USD';
  reconstruction: 'NONE' | 'WORLD_PRE2001_EXPONENTIAL_19981231_20001229';
  initialAthUsd: number; sources: DatasetSource[];
  observations: PriceObservation[]; rows: MarketRow[]; warnings: string[]; ndxCrosscheck?: NdxCrosscheck;
}
export interface AlignmentOptions { asOf: string; reconstructWorldPre2001?: boolean }
const seriesMetadata: Readonly<Record<PriceObservation['series'], readonly [PriceObservation['currency'], PriceObservation['priceType']]>> = {
  NDX_USD: ['USD', 'PRICE'], SPY_ADJ_USD: ['USD', 'ADJUSTED'], QQQ_ADJ_USD: ['USD', 'ADJUSTED'],
  WORLD_NET_EUR: ['EUR', 'NET_RETURN'], WORLD_PRICE_EUR: ['EUR', 'PRICE'], WORLD_PRICE_USD: ['USD', 'PRICE'],
};
function nonempty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }
export function validateMarketRows(rows: readonly MarketRow[], asOf?: string): void {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('Market dataset contains no rows');
  if (asOf !== undefined) parseAsOf(asOf);
  let previous = '';
  for (const row of rows) {
    if (!row || !isNyseSession(row.session) || row.session <= previous) throw new Error('Market sessions must be unique, sorted NYSE sessions');
    previous = row.session;
    for (const field of ['ndxCloseUsd', 'worldEur', 'sp500Eur', 'nasdaqEur'] as const) if (!Number.isFinite(row[field]) || row[field] <= 0) throw new Error(`Invalid ${field} at ${row.session}`);
    if (row.cashIndexEur !== undefined && (!Number.isFinite(row.cashIndexEur) || row.cashIndexEur <= 0)) throw new Error(`Invalid money-market index at ${row.session}`);
    if (row.monthlyFlowCents !== undefined && (!Number.isSafeInteger(row.monthlyFlowCents) || row.monthlyFlowCents < 0)) throw new Error(`Invalid frozen monthly flow at ${row.session}`);
    if (row.worldTrendEur !== undefined && (!Number.isFinite(row.worldTrendEur) || row.worldTrendEur <= 0)) throw new Error(`Invalid World trend at ${row.session}`);
    if (row.complete !== true || typeof row.synthetic !== 'boolean' || !nonempty(row.source) || !nonempty(row.sourceRevision)) throw new Error(`Incomplete price provenance at ${row.session}`);
    parseAsOf(row.fetchedAt);
    if (asOf !== undefined && !isFinalClose(row.session, asOf)) throw new Error(`Unconfirmed close at ${row.session}`);
  }
}
export function alignObservations(observations: readonly PriceObservation[], options: AlignmentOptions): MarketRow[] {
  parseAsOf(options.asOf);
  const bySeries = new Map<PriceObservation['series'], Map<string, PriceObservation>>();
  for (const item of observations) {
    parseSession(item.session); parseAsOf(item.fetchedAt);
    const metadata = seriesMetadata[item.series];
    if (!metadata || item.currency !== metadata[0] || item.priceType !== metadata[1] || !Number.isFinite(item.value) || item.value <= 0 || !nonempty(item.revision) || !nonempty(item.source)) throw new Error(`Invalid observation ${item.series}/${item.session}`);
    if (!isNyseSession(item.session) || !item.complete || !isFinalClose(item.session, options.asOf)) continue;
    let series = bySeries.get(item.series); if (!series) { series = new Map(); bySeries.set(item.series, series); }
    if (series.has(item.session)) throw new Error(`Duplicate observation ${item.series}/${item.session}; select provider/revision explicitly`);
    series.set(item.session, item);
  }
  const ndx = bySeries.get('NDX_USD'), world = bySeries.get('WORLD_NET_EUR'), priceEur = bySeries.get('WORLD_PRICE_EUR'), priceUsd = bySeries.get('WORLD_PRICE_USD');
  const spy = bySeries.get('SPY_ADJ_USD'), qqq = bySeries.get('QQQ_ADJ_USD');
  if (!ndx || !world || !priceEur || !priceUsd || !spy || !qqq) throw new Error('Missing required historical series (including original World Price EUR/USD FX)');
  const anchor = '2000-12-29', origin = Date.parse('1998-12-31T00:00:00Z');
  const anchorNet = world.get(anchor), anchorPrice = priceEur.get(anchor);
  if (options.reconstructWorldPre2001 && (!anchorNet || !anchorPrice)) throw new Error('Explicit World reconstruction requires observed NETR and Price at 2000-12-29');
  const rows: MarketRow[] = [];
  for (const session of [...ndx.keys()].sort()) {
    const n = ndx.get(session)!, w = world.get(session), pe = priceEur.get(session), pu = priceUsd.get(session), s = spy.get(session), q = qqq.get(session);
    if (!pe || !pu || !s || !q) continue;
    let worldEur = w?.value, worldTrendEur: number | undefined;
    const reconstruct = !w && options.reconstructWorldPre2001 && session >= '1998-12-31' && session < anchor;
    if (reconstruct) {
      const factor = anchorNet!.value / anchorPrice!.value;
      const elapsed = (Date.parse(`${session}T00:00:00Z`) - origin) / (Date.parse(`${anchor}T00:00:00Z`) - origin);
      worldEur = pe.value * factor ** elapsed;
      worldTrendEur = pe.value * factor;
    }
    if (worldEur === undefined) continue;
    const inputs = [n, ...(w ? [w] : [anchorNet!, anchorPrice!]), pe, pu, s, q];
    const revision = sha256(inputs.map((item) => `${item.series}:${item.revision}`).join('|') + (reconstruct ? '|WORLD_RECONSTRUCTION_V1' : ''));
    rows.push({ session, ndxCloseUsd: n.value, worldEur, sp500Eur: s.value * pe.value / pu.value, nasdaqEur: q.value * pe.value / pu.value,
      ...(worldTrendEur === undefined ? {} : { worldTrendEur }), source: [...new Set(inputs.map((item) => item.source))].sort().join('+') + (reconstruct ? '+WORLD_PRE2001_APPROXIMATION' : ''),
      sourceRevision: revision, fetchedAt: inputs.map((item) => item.fetchedAt).sort().at(-1)!, complete: true, synthetic: false });
  }
  validateMarketRows(rows, options.asOf); return rows;
}
export function historicalAth(rows: readonly MarketRow[] | readonly PriceObservation[], beforeSession: string): number {
  parseSession(beforeSession); let ath = 0;
  for (const row of rows) {
    if (row.session >= beforeSession || !row.complete) continue;
    const value = 'ndxCloseUsd' in row ? row.ndxCloseUsd : row.series === 'NDX_USD' ? row.value : 0;
    if (!Number.isFinite(value) || value < 0) throw new Error('Invalid ATH history');
    ath = Math.max(ath, value);
  }
  return ath;
}
export function validateDataset(value: unknown): MarketDataset {
  if (!value || typeof value !== 'object') throw new Error('Invalid market dataset');
  const data = value as MarketDataset;
  if (data.schemaVersion !== 1 || data.fxMethod !== 'MSCI_WORLD_PRICE_EUR_DIV_USD' || !['NONE', 'WORLD_PRE2001_EXPONENTIAL_19981231_20001229'].includes(data.reconstruction) || typeof data.synthetic !== 'boolean' || !nonempty(data.calendarRevision) || !Array.isArray(data.sources) || !Array.isArray(data.observations) || !Array.isArray(data.warnings) || !data.warnings.every((warning) => typeof warning === 'string') || !Number.isFinite(data.initialAthUsd) || data.initialAthUsd < 0) throw new Error('Invalid market dataset metadata');
  parseAsOf(data.createdAt); parseAsOf(data.asOf); validateMarketRows(data.rows, data.asOf);
  if (data.synthetic !== data.rows.some((row) => row.synthetic)) throw new Error('Dataset synthetic label differs from rows');
  const revisions = new Set<string>();
  for (const source of data.sources) {
    if (!source || !['YAHOO', 'FRED', 'MSCI'].includes(source.provider) || !/^https:\/\//.test(source.url) || !/^[a-f0-9]{64}$/.test(source.sha256) || source.revision !== `${source.provider}:${source.sha256}` || !Array.isArray(source.attempts) || !Number.isSafeInteger(source.bytes) || source.bytes <= 0) throw new Error('Invalid source provenance');
    parseAsOf(source.fetchedAt); revisions.add(source.revision);
    if (!data.synthetic && (typeof source.rawBody !== 'string' || sha256(source.rawBody) !== source.sha256 || new TextEncoder().encode(source.rawBody).byteLength !== source.bytes)) throw new Error('Source raw response hash or byte length does not match');
  }
  if (!data.synthetic) {
    if (!data.sources.length || !data.observations.length) throw new Error('Real datasets require original observations and source provenance');
    for (const item of data.observations) if (!revisions.has(item.revision)) throw new Error(`Unverifiable observation revision: ${item.revision}`);
    for (const source of data.sources) {
      const selected = data.observations.filter((item) => item.revision === source.revision);
      if (!selected.length) continue;
      const series = selected[0].series, document = { body: source.rawBody!, provenance: source };
      let parsed: ProviderResult;
      if (source.provider === 'FRED') {
        const url = new URL(source.url);
        const start = url.searchParams.get('cosd'), end = url.searchParams.get('coed');
        parsed = start && end ? parseFred(document, data.asOf, { start, end }) : parseFred(document, data.asOf);
      } else if (source.provider === 'YAHOO') parsed = parseYahoo(document, series === 'NDX_USD' ? '^NDX' : series === 'SPY_ADJ_USD' ? 'SPY' : 'QQQ', data.asOf);
      else parsed = parseMsci(document, series === 'WORLD_PRICE_USD' ? 'USD' : 'EUR', series === 'WORLD_NET_EUR' ? 'NETR' : 'STRD', data.asOf);
      if (selected.length !== parsed.observations.length || selected.some((item, index) => {
        const original = parsed.observations[index];
        return (Object.keys(original) as (keyof PriceObservation)[]).some((key) => original[key] !== item[key]);
      })) throw new Error(`Observations do not match hashed raw source: ${source.revision}`);
    }
    const rebuilt = alignObservations(data.observations, { asOf: data.asOf, reconstructWorldPre2001: data.reconstruction !== 'NONE' });
    const keys = ['session', 'ndxCloseUsd', 'worldEur', 'sp500Eur', 'nasdaqEur', 'worldTrendEur', 'source', 'sourceRevision', 'fetchedAt', 'complete', 'synthetic'] as const;
    if (rebuilt.length !== data.rows.length || rebuilt.some((row, index) => keys.some((key) => {
      const expected = row[key], actual = data.rows[index][key];
      return typeof expected === 'number' && typeof actual === 'number' ? Math.abs(expected - actual) > 1e-12 * Math.max(1, Math.abs(expected)) : expected !== actual;
    }))) throw new Error('Dataset rows do not reconcile with original observations and FX');
    if (historicalAth(data.observations, data.rows[0].session) !== data.initialAthUsd) throw new Error('Dataset initial ATH does not reconcile');
  }
  return data;
}
export function exportDatasetJson(dataset: MarketDataset): string { return JSON.stringify(validateDataset(dataset), null, 2) + '\n'; }
export function importDatasetJson(input: string): MarketDataset { return validateDataset(JSON.parse(input)); }
const columns = ['session', 'ndxCloseUsd', 'worldEur', 'sp500Eur', 'nasdaqEur', 'worldTrendEur', 'source', 'sourceRevision', 'fetchedAt', 'complete', 'synthetic'] as const;
export function exportDatasetCsv(dataset: MarketDataset): string {
  validateDataset(dataset);
  const { rows, ...metadata } = dataset;
  // One JSON cell per field preserves full precision and quoted provenance without locale ambiguity.
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  return `# stable-funds-dataset-v1 ${JSON.stringify(metadata)}\n${columns.join(',')}\n` + rows.map((row) => columns.map((column) => quote(JSON.stringify(row[column] ?? null))).join(',')).join('\n') + '\n';
}
function parseCsvLine(line: string): string[] {
  const cells: string[] = []; let cell = '', quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"') { if (quoted && line[index + 1] === '"') { cell += '"'; index++; } else quoted = !quoted; }
    else if (char === ',' && !quoted) { cells.push(cell); cell = ''; } else cell += char;
  }
  if (quoted) throw new Error('Unclosed CSV quote'); cells.push(cell); return cells;
}
export function importDatasetCsv(input: string): MarketDataset {
  const lines = input.trim().split(/\r?\n/), prefix = '# stable-funds-dataset-v1 ';
  if (!lines[0]?.startsWith(prefix) || lines[1] !== columns.join(',')) throw new Error('CSV must include stable-funds provenance metadata and exact header');
  const metadata = JSON.parse(lines[0].slice(prefix.length)) as Omit<MarketDataset, 'rows'>;
  const rows = lines.slice(2).map((line) => {
    const values = parseCsvLine(line); if (values.length !== columns.length) throw new Error('Invalid market CSV width');
    const fields = Object.fromEntries(columns.map((key, index) => [key, JSON.parse(values[index])]));
    if (fields.worldTrendEur === null) delete fields.worldTrendEur;
    return fields as unknown as MarketRow;
  });
  return validateDataset({ ...metadata, rows });
}
export function createDataset(observations: PriceObservation[], sources: DatasetSource[], options: AlignmentOptions, createdAt: string, warnings: string[] = []): MarketDataset {
  const rows = alignObservations(observations, options);
  return validateDataset({ schemaVersion: 1, createdAt, asOf: options.asOf, calendarRevision: CALENDAR_REVISION, synthetic: false, fxMethod: 'MSCI_WORLD_PRICE_EUR_DIV_USD', reconstruction: options.reconstructWorldPre2001 ? 'WORLD_PRE2001_EXPONENTIAL_19981231_20001229' : 'NONE', initialAthUsd: historicalAth(observations, rows[0].session), sources, observations, rows, warnings });
}
