import type { PriceObservation } from '@stable-funds/contracts';
import { isFinalClose, isNyseSession, parseAsOf, parseSession } from './calendar.js';
import { fetchDocument, type HttpDocument, type HttpOptions, type SourceProvenance } from './http.js';

export interface ProviderResult { observations: PriceObservation[]; provenance: SourceProvenance; raw: string }
export interface HistoricalRange { start: string; end: string; asOf: string }
export type YahooSymbol = '^NDX' | 'SPY' | 'QQQ';
export const MSCI_ENDPOINT = 'https://app2.msci.com/products/service/index/indexmaster/getLevelDataForGraph';
const yahooSessionFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
function validateRange(range: HistoricalRange): void {
  parseSession(range.start); parseSession(range.end); parseAsOf(range.asOf);
  if (range.start > range.end) throw new Error('Historical start exceeds end');
}
function observation(series: PriceObservation['series'], session: string, value: number, currency: 'EUR' | 'USD', priceType: PriceObservation['priceType'], document: HttpDocument, asOf: string): PriceObservation {
  parseSession(session);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Invalid ${series} value at ${session}`);
  return { series, session, value, currency, priceType, source: document.provenance.provider, fetchedAt: document.provenance.fetchedAt, revision: document.provenance.revision, complete: isFinalClose(session, asOf) };
}
export function parseYahoo(document: HttpDocument, symbol: YahooSymbol, asOf: string): ProviderResult {
  parseAsOf(asOf);
  const payload = JSON.parse(document.body) as { chart?: { error?: unknown; result?: { meta?: { currency?: string; symbol?: string }; timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[]; adjclose?: { adjclose?: (number | null)[] }[] } }[] } };
  const result = payload.chart?.result?.[0];
  if (payload.chart?.error || !result || result.meta?.currency !== 'USD' || result.meta.symbol !== symbol) throw new Error(`Invalid Yahoo payload for ${symbol}`);
  const values = symbol === '^NDX' ? result.indicators?.quote?.[0]?.close : result.indicators?.adjclose?.[0]?.adjclose;
  if (!result.timestamp || !values || values.length !== result.timestamp.length) throw new Error(`Missing ${symbol === '^NDX' ? 'price close' : 'adjusted close'} for ${symbol}`);
  const series: PriceObservation['series'] = symbol === '^NDX' ? 'NDX_USD' : symbol === 'SPY' ? 'SPY_ADJ_USD' : 'QQQ_ADJ_USD';
  const observations: PriceObservation[] = [];
  for (let index = 0; index < result.timestamp.length; index++) {
    const value = values[index]; if (value === null) continue;
    const timestamp = result.timestamp[index];
    if (!Number.isFinite(timestamp)) throw new Error('Invalid Yahoo timestamp');
    // Daily chart timestamps are exchange-local session starts, never date-shift an FX fixing.
    const session = yahooSessionFormatter.format(new Date(timestamp * 1_000));
    if (!isNyseSession(session)) continue;
    observations.push(observation(series, session, value, 'USD', symbol === '^NDX' ? 'PRICE' : 'ADJUSTED', document, asOf));
  }
  return { observations, provenance: document.provenance, raw: document.body };
}
export async function downloadYahoo(symbol: YahooSymbol, range: HistoricalRange, options: HttpOptions = {}): Promise<ProviderResult> {
  validateRange(range);
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  url.search = new URLSearchParams({ period1: String(Date.parse(`${range.start}T00:00:00Z`) / 1_000), period2: String(Date.parse(`${range.end}T00:00:00Z`) / 1_000 + 86_400), interval: '1d', events: 'history', includeAdjustedClose: 'true' }).toString();
  return parseYahoo(await fetchDocument(url.toString(), 'YAHOO', options), symbol, range.asOf);
}
export function parseFred(document: HttpDocument, asOf: string, range?: Pick<HistoricalRange, 'start' | 'end'>): ProviderResult {
  parseAsOf(asOf);
  if (range) {
    parseSession(range.start); parseSession(range.end);
    if (range.start > range.end) throw new Error('Historical start exceeds end');
  }
  const lines = document.body.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (!/^(observation_date|DATE),NASDAQ100$/.test(lines[0] ?? '')) throw new Error('Invalid FRED NASDAQ100 CSV header');
  const observations: PriceObservation[] = [];
  for (const line of lines.slice(1)) {
    const fields = line.split(','); if (fields.length !== 2) throw new Error('Invalid FRED CSV row');
    const [session, raw] = fields;
    if (range && (session < range.start || session > range.end)) {
      const date = new Date(`${session}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(session) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== session) throw new Error(`Invalid session: ${session}`);
      continue;
    }
    parseSession(session);
    if (raw === '.' || raw === '') continue;
    if (!isNyseSession(session)) continue;
    observations.push(observation('NDX_USD', session, Number(raw), 'USD', 'PRICE', document, asOf));
  }
  return { observations, provenance: document.provenance, raw: document.body };
}
export async function downloadFred(range: HistoricalRange, options: HttpOptions = {}): Promise<ProviderResult> {
  validateRange(range);
  const url = new URL('https://fred.stlouisfed.org/graph/fredgraph.csv');
  url.search = new URLSearchParams({ id: 'NASDAQ100', cosd: range.start, coed: range.end }).toString();
  return parseFred(await fetchDocument(url.toString(), 'FRED', options), range.asOf, range);
}
export function parseMsci(document: HttpDocument, currency: 'EUR' | 'USD', variant: 'NETR' | 'STRD', asOf: string): ProviderResult {
  parseAsOf(asOf);
  const payload = JSON.parse(document.body) as { msci_index_code?: string | number; index_variant_type?: string; ISO_currency_symbol?: string; indexes?: { INDEX_LEVELS?: { calc_date: number | string; level_eod: number }[] } };
  if (String(payload.msci_index_code) !== '990100' || payload.index_variant_type !== variant || payload.ISO_currency_symbol !== currency || !Array.isArray(payload.indexes?.INDEX_LEVELS)) throw new Error('MSCI response does not match World currency/variant/index');
  if (variant === 'NETR' && currency !== 'EUR') throw new Error('World NETR must be EUR');
  const observations: PriceObservation[] = [];
  for (const level of payload.indexes.INDEX_LEVELS) {
    const raw = String(level.calc_date);
    if (!/^\d{8}$/.test(raw)) throw new Error('Invalid MSCI date');
    const session = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    parseSession(session);
    if (!isNyseSession(session)) continue;
    observations.push(observation(variant === 'NETR' ? 'WORLD_NET_EUR' : currency === 'EUR' ? 'WORLD_PRICE_EUR' : 'WORLD_PRICE_USD', session, level.level_eod, currency, variant === 'NETR' ? 'NET_RETURN' : 'PRICE', document, asOf));
  }
  return { observations, provenance: document.provenance, raw: document.body };
}
export async function downloadMsci(currency: 'EUR' | 'USD', variant: 'NETR' | 'STRD', range: HistoricalRange, options: HttpOptions = {}): Promise<ProviderResult> {
  validateRange(range);
  const url = new URL(MSCI_ENDPOINT);
  url.search = new URLSearchParams({ currency_symbol: currency, index_variant: variant, start_date: range.start.replaceAll('-', ''), end_date: range.end.replaceAll('-', ''), data_frequency: 'DAILY', index_codes: '990100' }).toString();
  return parseMsci(await fetchDocument(url.toString(), 'MSCI', options), currency, variant, range.asOf);
}
export interface NdxCrosscheck { commonSessions: number; discrepancies: { session: string; yahoo: number; fred: number; difference: number }[]; toleranceUsd: number }
export function crosscheckNdx(yahoo: readonly PriceObservation[], fred: readonly PriceObservation[], toleranceUsd = 0.1): NdxCrosscheck {
  if (!Number.isFinite(toleranceUsd) || toleranceUsd < 0) throw new Error('Invalid NDX crosscheck tolerance');
  const fredBySession = new Map(fred.filter((item) => item.series === 'NDX_USD' && item.complete).map((item) => [item.session, item.value]));
  const discrepancies: NdxCrosscheck['discrepancies'] = []; let commonSessions = 0;
  for (const item of yahoo) {
    if (item.series !== 'NDX_USD' || !item.complete) continue;
    const reference = fredBySession.get(item.session); if (reference === undefined) continue;
    commonSessions++;
    if (Math.abs(item.value - reference) > toleranceUsd) discrepancies.push({ session: item.session, yahoo: item.value, fred: reference, difference: item.value - reference });
  }
  return { commonSessions, discrepancies, toleranceUsd };
}
