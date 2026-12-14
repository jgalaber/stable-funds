import { describe, expect, it, vi } from 'vitest';
import type { MarketRow, PriceObservation } from '@stable-funds/contracts';
import { CALENDAR_REVISION, isCompleteMonthEnd, isFinalClose, isNyseSession, latestCompleteSession, nextNyseSession, nyseCloseInstant, nyseSessions } from './calendar.js';
import { alignObservations, createDataset, exportDatasetCsv, exportDatasetJson, historicalAth, importDatasetCsv, importDatasetJson, validateMarketRows, type MarketDataset } from './dataset.js';
import { fetchDocument, sha256, type HttpDocument } from './http.js';
import { crosscheckNdx, downloadFred, downloadMsci, downloadYahoo, parseFred, parseMsci, parseYahoo } from './providers.js';
import { buildSnapshots } from './snapshots.js';
import { appendHistoricalDataset } from './historical.js';
import { FRED_FIXTURE, MSCI_EUR_NET_FIXTURE, YAHOO_NDX_FIXTURE, YAHOO_SPY_FIXTURE } from './fixtures/responses.js';

const asOf = '2026-12-09T12:00:00Z';
function fixtureDocument(body: string, provider: 'YAHOO' | 'MSCI' | 'FRED'): HttpDocument {
  const hash = sha256(body);
  return { body, provenance: { provider, url: 'https://fixture.invalid/SYNTHETIC_TEST_RESPONSE', fetchedAt: asOf, sha256: hash, revision: `${provider}:${hash}`, bytes: Buffer.byteLength(body), contentType: 'application/json', attempts: [] } };
}
function syntheticRows(count = 350): MarketRow[] {
  return nyseSessions('2024-01-02', '2026-12-08').slice(0, count).map((session, index) => ({ session, ndxCloseUsd: index === 0 ? 500 : 100 + index / 10, worldEur: 100 + index / 5, sp500Eur: 90 + index / 4, nasdaqEur: 80 + index / 3, source: 'SYNTHETIC_TEST_ONLY', sourceRevision: 'FIXTURE-1', fetchedAt: asOf, complete: true, synthetic: true }));
}
const metadata: Record<PriceObservation['series'], readonly [PriceObservation['currency'], PriceObservation['priceType']]> = { NDX_USD: ['USD', 'PRICE'], SPY_ADJ_USD: ['USD', 'ADJUSTED'], QQQ_ADJ_USD: ['USD', 'ADJUSTED'], WORLD_NET_EUR: ['EUR', 'NET_RETURN'], WORLD_PRICE_EUR: ['EUR', 'PRICE'], WORLD_PRICE_USD: ['USD', 'PRICE'] };
function fixtureObservation(series: PriceObservation['series'], session: string, value: number): PriceObservation {
  return { series, session, value, currency: metadata[series][0], priceType: metadata[series][1], source: 'SYNTHETIC_TEST_ONLY', fetchedAt: asOf, revision: 'FIXTURE-OBSERVATION', complete: true };
}
function syntheticDataset(): MarketDataset { return { schemaVersion: 1, createdAt: asOf, asOf, calendarRevision: CALENDAR_REVISION, synthetic: true, fxMethod: 'MSCI_WORLD_PRICE_EUR_DIV_USD', reconstruction: 'NONE', initialAthUsd: 0, sources: [], observations: [], rows: syntheticRows(2), warnings: ['SYNTHETIC TEST ONLY'] }; }

describe('NYSE calendar, final close and complete month', () => {
  it.each(['2001-09-11', '2001-09-12', '2001-09-13', '2001-09-14', '2012-10-29', '2012-10-30', '2004-06-11', '2007-01-02', '2018-12-05', '2025-01-09', '2026-04-03', '2026-07-03'])('closes on %s', (session) => expect(isNyseSession(session)).toBe(false));
  it('handles historical holiday start dates and Saturday New Year', () => {
    expect(isNyseSession('1997-01-20')).toBe(true); expect(isNyseSession('1998-01-19')).toBe(false);
    expect(isNyseSession('2021-06-18')).toBe(true); expect(isNyseSession('2022-06-20')).toBe(false);
    expect(isNyseSession('2021-12-31')).toBe(true); expect(isNyseSession('2028-12-29')).toBe(true);
    expect(() => isNyseSession('2026-02-30')).toThrow(); expect(() => isNyseSession('1989-12-29')).toThrow();
  });
  it('uses New York DST and historical exceptional/early closes', () => {
    expect(nyseCloseInstant('2026-03-06')).toBe('2026-03-06T21:00:00.000Z');
    expect(nyseCloseInstant('2026-03-09')).toBe('2026-03-09T20:00:00.000Z');
    expect(nyseCloseInstant('2026-11-27')).toBe('2026-11-27T18:00:00.000Z');
    expect(nyseCloseInstant('2003-12-26')).toBe('2003-12-26T18:00:00.000Z');
    expect(nyseCloseInstant('1996-07-05')).toBe('1996-07-05T17:00:00.000Z');
    expect(nyseCloseInstant('2013-07-03')).toBe('2013-07-03T17:00:00.000Z');
    expect(nyseCloseInstant('2005-06-01')).toBe('2005-06-01T19:56:00.000Z');
  });
  it('never promotes a partial final row into a month end', () => {
    expect(isCompleteMonthEnd('2026-12-08', asOf)).toBe(false);
    expect(isCompleteMonthEnd('2026-11-30', '2026-11-30T20:59:59Z')).toBe(false);
    expect(isCompleteMonthEnd('2026-11-30', '2026-11-30T21:00:00Z')).toBe(true);
    expect(isFinalClose('2026-11-27', '2026-11-27T17:59:59Z')).toBe(false);
    expect(latestCompleteSession('2026-11-27T17:00:00Z')).toBe('2026-11-25');
    expect(nextNyseSession('2026-11-25')).toBe('2026-11-27');
    expect(() => latestCompleteSession('2026-11-27')).toThrow(/instant/);
  });
});

describe('HTTP production adapters with marked synthetic response fixtures', () => {
  it('uses adjusted ETF closes but raw NDX price closes', () => {
    const spy = parseYahoo(fixtureDocument(YAHOO_SPY_FIXTURE, 'YAHOO'), 'SPY', asOf);
    expect(spy.observations.map((item) => item.value)).toEqual([100, 102]);
    const ndx = parseYahoo(fixtureDocument(YAHOO_NDX_FIXTURE, 'YAHOO'), '^NDX', asOf);
    expect(ndx.observations.map((item) => item.value)).toEqual([1000, 1010]);
    expect(() => parseYahoo(fixtureDocument(YAHOO_NDX_FIXTURE, 'YAHOO'), 'SPY', asOf)).toThrow(/payload/);
    const missingAdjusted = JSON.parse(YAHOO_SPY_FIXTURE); delete missingAdjusted.chart.result[0].indicators.adjclose;
    expect(() => parseYahoo(fixtureDocument(JSON.stringify(missingAdjusted), 'YAHOO'), 'SPY', asOf)).toThrow(/adjusted close/);
  });
  it('parses FRED missing observations without forward filling and validates MSCI variant', () => {
    expect(parseFred(fixtureDocument(FRED_FIXTURE, 'FRED'), asOf).observations.map((item) => item.value)).toEqual([1000, 1010]);
    expect(parseMsci(fixtureDocument(MSCI_EUR_NET_FIXTURE, 'MSCI'), 'EUR', 'NETR', asOf).observations).toHaveLength(2);
    expect(() => parseMsci(fixtureDocument(MSCI_EUR_NET_FIXTURE, 'MSCI'), 'USD', 'STRD', asOf)).toThrow(/variant/);
    expect(() => parseFred(fixtureDocument('<html>blocked</html>', 'FRED'), asOf)).toThrow(/header/);
  });
  it('filters a full-history FRED response to the requested NYSE range', async () => {
    const range = { start: '2026-12-12', end: '2026-12-14', asOf: '2026-12-15T12:00:00Z' };
    const body = 'observation_date,NASDAQ100\n1986-01-02,131.250\n2026-12-11,1000\n2026-12-14,1010\n';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
    const result = await downloadFred(range, { fetch: fetcher });
    expect(result.observations.map(item => [item.session, item.value])).toEqual([['2026-12-14', 1010]]);
    expect(result.raw).toBe(body);
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.searchParams.get('cosd')).toBe(range.start);
    expect(url.searchParams.get('coed')).toBe(range.end);
  });
  it('constructs actual Yahoo and original MSCI HTTP queries with injected fetch', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(YAHOO_SPY_FIXTURE)).mockResolvedValueOnce(new Response(MSCI_EUR_NET_FIXTURE));
    const range = { start: '2026-12-01', end: '2026-12-02', asOf };
    await downloadYahoo('SPY', range, { fetch: fetcher }); await downloadMsci('EUR', 'NETR', range, { fetch: fetcher });
    expect(String(fetcher.mock.calls[0][0])).toContain('includeAdjustedClose=true');
    expect(String(fetcher.mock.calls[1][0])).toContain('index_codes=990100');
    expect(String(fetcher.mock.calls[1][0])).toContain('start_date=20261201');
  });
  it('limits retries, records attempts, caches only explicit shared cache and never retries 4xx', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('busy', { status: 503 })).mockResolvedValueOnce(new Response('ok'));
    const cache = new Map<string, HttpDocument>();
    const document = await fetchDocument('https://fixture.invalid/data', 'YAHOO', { fetch: fetcher, sleep: async () => {}, retries: 1, cache });
    expect(document.provenance.attempts).toHaveLength(2); expect(document.provenance.sha256).toBe(sha256('ok'));
    await fetchDocument('https://fixture.invalid/data', 'YAHOO', { fetch: fetcher, cache }); expect(fetcher).toHaveBeenCalledTimes(2);
    const denied = vi.fn<typeof fetch>().mockResolvedValue(new Response('denied', { status: 403 }));
    await expect(fetchDocument('https://fixture.invalid/denied', 'YAHOO', { fetch: denied, retries: 3 })).rejects.toThrow(/403/); expect(denied).toHaveBeenCalledTimes(1);
    const failed = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));
    await expect(fetchDocument('https://fixture.invalid/offline', 'YAHOO', { fetch: failed, retries: 2, sleep: async () => {} })).rejects.toThrow(/offline/); expect(failed).toHaveBeenCalledTimes(3);
  });
  it('times out even an injected transport which ignores AbortSignal', async () => {
    const pending = Promise.withResolvers<Response>(); const fetcher = vi.fn<typeof fetch>().mockReturnValue(pending.promise);
    await expect(fetchDocument('https://fixture.invalid/hang', 'YAHOO', { fetch: fetcher, timeoutMs: 1, retries: 0 })).rejects.toThrow(/Timeout/);
  });
  it('reports NDX disagreements rather than silently replacing closes', () => {
    const a = fixtureObservation('NDX_USD', '2026-12-01', 100), b = { ...a, value: 102, source: 'FRED' };
    expect(crosscheckNdx([a], [b]).discrepancies).toEqual([{ session: a.session, yahoo: 100, fred: 102, difference: -2 }]);
  });
});

describe('aligned original FX, reconstruction, snapshots and offline imports', () => {
  it('uses same-session World Price EUR/USD, never spot FX or forward-fill', () => {
    const observations: PriceObservation[] = [];
    for (const session of ['2026-12-01', '2026-12-02']) for (const series of Object.keys(metadata) as PriceObservation['series'][]) {
      if (session === '2026-12-02' && series === 'QQQ_ADJ_USD') continue;
      observations.push(fixtureObservation(series, session, series === 'WORLD_PRICE_USD' ? 200 : 100));
    }
    const rows = alignObservations(observations, { asOf });
    expect(rows).toHaveLength(1); expect(rows[0].sp500Eur).toBe(50); expect(rows[0].nasdaqEur).toBe(50);
    expect(() => alignObservations([...observations, observations[0]], { asOf })).toThrow(/Duplicate/);
  });
  it('requires explicit pre2001 reconstruction and retains price-only trend', () => {
    const observations: PriceObservation[] = [];
    for (const session of ['1999-03-10', '2000-12-29']) for (const series of Object.keys(metadata) as PriceObservation['series'][]) {
      if (series === 'WORLD_NET_EUR' && session === '1999-03-10') continue;
      observations.push(fixtureObservation(series, session, series === 'WORLD_NET_EUR' ? 200 : 100));
    }
    expect(alignObservations(observations, { asOf })).toHaveLength(1);
    const rows = alignObservations(observations, { asOf, reconstructWorldPre2001: true });
    expect(rows).toHaveLength(2); expect(rows[0].worldTrendEur).toBe(200);
    expect(rows[0].worldEur).toBeGreaterThan(100); expect(rows[0].worldEur).toBeLessThan(200);
    expect(rows[0].source).toContain('WORLD_PRE2001_APPROXIMATION');
    expect(() => alignObservations(observations.filter((item) => item.series !== 'WORLD_NET_EUR'), { asOf, reconstructWorldPre2001: true })).toThrow();
  });
  it('enforces strict warmup and retains the ATH before emitted snapshot window', () => {
    const rows = syntheticRows(); const snapshots = buildSnapshots(rows, { asOf, warmup: 'STRICT' });
    expect(snapshots[0].session).toBe(rows[252].session); expect(snapshots).toHaveLength(rows.length - 252);
    expect(historicalAth(rows, snapshots[0].session)).toBe(500);
    expect(snapshots.every((snapshot) => Number.isFinite(snapshot.ndxSma200Usd) && snapshot.covariance63Annualized !== null)).toBe(true);
    expect(() => buildSnapshots(rows.slice(0, 252), { asOf, warmup: 'STRICT' })).toThrow(/252 prior/);
  });
  it('explicitly marks permissive unavailable indicators, computes monthly covariance only, and keeps incomplete month false', () => {
    const rows = syntheticRows(); const snapshots = buildSnapshots(rows, { asOf, warmup: 'RESEARCH_PERMISSIVE' });
    expect(snapshots[0].warmup).toBe('RESEARCH_PERMISSIVE'); expect(snapshots[0].ndxSma200Usd).toBeNaN();
    expect(snapshots[0].momentum126).toEqual({ WORLD: 0, SP500: 0 }); expect(snapshots[0].covariance63Annualized).toBeNull();
    expect(Number.isFinite(snapshots[199].ndxSma200Usd)).toBe(true);
    const firstCov = snapshots.findIndex((snapshot) => snapshot.covariance63Annualized !== null); expect(firstCov).toBeGreaterThanOrEqual(63);
    expect(snapshots[firstCov].isCompleteMonthEnd).toBe(true);
    expect(snapshots[firstCov + 1].covariance63Annualized).toBe(snapshots[firstCov].covariance63Annualized);
    const midMonth = nyseSessions('2026-12-01', '2026-12-08').map((session) => ({ ...rows[0], session }));
    expect(buildSnapshots(midMonth, { asOf, warmup: 'RESEARCH_PERMISSIVE' }).at(-1)?.isCompleteMonthEnd).toBe(false);
  });
  it('uses World trend price for trend comparisons, NETR for momentum and covariance', () => {
    const rows = syntheticRows().map((row, index) => ({ ...row, worldTrendEur: 500 + index }));
    const snapshot = buildSnapshots(rows, { asOf, warmup: 'STRICT' })[0];
    expect(snapshot.coreCloseEur.WORLD).toBe(rows[252].worldTrendEur);
    expect(snapshot.momentum126.WORLD).toBeCloseTo(rows[252].worldEur / rows[126].worldEur - 1, 12);
    expect(snapshot.coreSma200Eur.WORLD).toBeGreaterThan(snapshot.coreSma200Eur.SP500);
  });
  it('rejects duplicate, invalid, partial, future and missing-provenance rows', () => {
    const rows = syntheticRows(2);
    expect(() => validateMarketRows([rows[0], rows[0]], asOf)).toThrow();
    for (const patch of [{ complete: false }, { ndxCloseUsd: Number.NaN }, { worldEur: 0 }, { sourceRevision: '' }]) expect(() => validateMarketRows([{ ...rows[0], ...patch }], asOf)).toThrow();
    expect(() => validateMarketRows([{ ...rows[0], session: '2026-12-09' }], '2026-12-09T12:00:00Z')).toThrow(/Unconfirmed/);
    expect(() => buildSnapshots([{ ...rows[0], complete: false }], { asOf, warmup: 'RESEARCH_PERMISSIVE' })).toThrow();
  });
  it('checks original raw-body hashes and reconciles every imported observation and FX row (synthetic transport fixture only)', () => {
    const ndxDocument = fixtureDocument(YAHOO_NDX_FIXTURE, 'YAHOO'), spyDocument = fixtureDocument(YAHOO_SPY_FIXTURE, 'YAHOO');
    const qqqPayload = JSON.parse(YAHOO_SPY_FIXTURE); qqqPayload.chart.result[0].meta.symbol = 'QQQ';
    const qqqDocument = fixtureDocument(JSON.stringify(qqqPayload), 'YAHOO'), netDocument = fixtureDocument(MSCI_EUR_NET_FIXTURE, 'MSCI');
    const eurPayload = JSON.parse(MSCI_EUR_NET_FIXTURE); eurPayload.index_variant_type = 'STRD';
    const usdPayload = structuredClone(eurPayload); usdPayload.ISO_currency_symbol = 'USD';
    const eurDocument = fixtureDocument(JSON.stringify(eurPayload), 'MSCI'), usdDocument = fixtureDocument(JSON.stringify(usdPayload), 'MSCI');
    const documents = [ndxDocument, spyDocument, qqqDocument, netDocument, eurDocument, usdDocument];
    const results = [parseYahoo(ndxDocument, '^NDX', asOf), parseYahoo(spyDocument, 'SPY', asOf), parseYahoo(qqqDocument, 'QQQ', asOf), parseMsci(netDocument, 'EUR', 'NETR', asOf), parseMsci(eurDocument, 'EUR', 'STRD', asOf), parseMsci(usdDocument, 'USD', 'STRD', asOf)];
    const dataset = createDataset(results.flatMap((result) => result.observations), documents.map((document) => ({ ...document.provenance, rawBody: document.body })), { asOf }, asOf, ['SYNTHETIC TRANSPORT FIXTURE — not historical observations']);
    expect(importDatasetJson(exportDatasetJson(dataset))).toEqual(dataset);
    expect(importDatasetCsv(exportDatasetCsv(dataset))).toEqual(dataset);
    const corruptedBody = structuredClone(dataset); corruptedBody.sources[0].rawBody += ' ';
    expect(() => importDatasetJson(JSON.stringify(corruptedBody))).toThrow(/hash/);
    const corruptedObservation = structuredClone(dataset); corruptedObservation.observations[0].value += 1;
    expect(() => importDatasetJson(JSON.stringify(corruptedObservation))).toThrow(/hashed raw source/);
    const corruptedRow = structuredClone(dataset); corruptedRow.rows[0].sp500Eur += 1;
    expect(() => importDatasetJson(JSON.stringify(corruptedRow))).toThrow(/reconcile/);
  });
  it('appends only new sessions without rewriting historical rows or original responses', () => {
    const transport = (session: string): MarketDataset => {
      const yahoo = (symbol: 'SPY' | 'QQQ') => fixtureDocument(JSON.stringify({ chart: { result: [{ meta: { symbol, currency: 'USD' }, timestamp: [Date.parse(`${session}T14:30:00Z`) / 1000], indicators: { quote: [{ close: [110] }], adjclose: [{ adjclose: [100] }] } }] } }), 'YAHOO');
      const msci = (currency: 'EUR' | 'USD', variant: 'NETR' | 'STRD') => fixtureDocument(JSON.stringify({ msci_index_code: '990100', index_variant_type: variant, ISO_currency_symbol: currency, indexes: { INDEX_LEVELS: [{ calc_date: Number(session.replaceAll('-', '')), level_eod: 100 }] } }), 'MSCI');
      const fred = fixtureDocument(`observation_date,NASDAQ100\n1986-01-02,131.250\n${session},1000\n`, 'FRED');
      fred.provenance.url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=NASDAQ100&cosd=${session}&coed=${session}`;
      const documents = [fred, yahoo('SPY'), yahoo('QQQ'), msci('EUR', 'NETR'), msci('EUR', 'STRD'), msci('USD', 'STRD')];
      const results = [parseFred(fred, asOf, { start: session, end: session }), parseYahoo(documents[1]!, 'SPY', asOf), parseYahoo(documents[2]!, 'QQQ', asOf), parseMsci(documents[3]!, 'EUR', 'NETR', asOf), parseMsci(documents[4]!, 'EUR', 'STRD', asOf), parseMsci(documents[5]!, 'USD', 'STRD', asOf)];
      return createDataset(results.flatMap(result => result.observations), documents.map(document => ({ ...document.provenance, rawBody: document.body })), { asOf }, asOf, ['SYNTHETIC TRANSPORT FIXTURE — not historical observations']);
    };
    const previous = transport('2026-12-01'), incremental = transport('2026-12-02');
    const merged = appendHistoricalDataset(previous, incremental);
    expect(merged.rows).toEqual([previous.rows[0], incremental.rows[0]]);
    expect(merged.sources).toEqual([...previous.sources, ...incremental.sources]);
    expect(importDatasetJson(exportDatasetJson(merged))).toEqual(merged);
    expect(() => appendHistoricalDataset(merged, incremental)).toThrow(/later sessions/);
  });
  it('round-trips marked synthetic JSON/CSV provenance and rejects unlabelled raw CSV or tampering', () => {
    const data = syntheticDataset(); data.rows[0].source = 'SYNTHETIC_TEST_ONLY,"quoted"';
    expect(importDatasetJson(exportDatasetJson(data))).toEqual(data);
    expect(importDatasetCsv(exportDatasetCsv(data))).toEqual(data);
    expect(() => importDatasetCsv('session,ndxCloseUsd\n2026-12-01,100')).toThrow(/provenance/);
    expect(() => importDatasetJson(JSON.stringify({ ...data, synthetic: false }))).toThrow();
    expect(() => importDatasetJson(JSON.stringify({ ...data, rows: [{ ...data.rows[0], synthetic: false }] }))).toThrow();
  });
});
