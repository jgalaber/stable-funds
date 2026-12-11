import { latestCompleteSession, nyseSessions } from './calendar.js';
import { createDataset, type MarketDataset } from './dataset.js';
import type { HttpOptions } from './http.js';
import { crosscheckNdx, downloadFred, downloadMsci, downloadYahoo, type HistoricalRange, type NdxCrosscheck, type ProviderResult } from './providers.js';

export interface HistoricalDownloadOptions extends HistoricalRange {
  reconstructWorldPre2001?: boolean; ndxProvider?: 'YAHOO' | 'FRED'; crosscheck?: boolean; http?: HttpOptions;
  ndxDiscrepancyPolicy?: 'REJECT' | 'REPORT';
}
export interface HistoricalDownload { dataset: MarketDataset; rawSources: ProviderResult[]; crosscheck: NdxCrosscheck | null }
export async function downloadHistorical(options: HistoricalDownloadOptions): Promise<HistoricalDownload> {
  const provider = options.ndxProvider ?? 'YAHOO';
  if (!['YAHOO', 'FRED'].includes(provider)) throw new Error('Unsupported NDX provider');
  if (options.ndxDiscrepancyPolicy !== undefined && !['REJECT', 'REPORT'].includes(options.ndxDiscrepancyPolicy)) throw new Error('Invalid NDX discrepancy policy');
  const http: HttpOptions = { ...options.http, cache: options.http?.cache ?? new Map() };
  const primary = provider === 'YAHOO' ? downloadYahoo('^NDX', options, http) : downloadFred(options, http);
  const [ndx, spy, qqq, net, eur, usd] = await Promise.all([primary, downloadYahoo('SPY', options, http), downloadYahoo('QQQ', options, http), downloadMsci('EUR', 'NETR', options, http), downloadMsci('EUR', 'STRD', options, http), downloadMsci('USD', 'STRD', options, http)]);
  const rawSources = [ndx, spy, qqq, net, eur, usd];
  const warnings = ['FX original: World Price EUR / World Price USD, mismos días MSCI; el endpoint diario no expone hora exacta de fixing. No mezclar con EURUSD spot.', 'Datos Yahoo/MSCI no oficiales; disponibilidad y derechos de uso no garantizados.'];
  let crosscheck: NdxCrosscheck | null = null;
  if (options.crosscheck !== false) {
    let secondary: ProviderResult | undefined;
    try { secondary = provider === 'YAHOO' ? await downloadFred(options, http) : await downloadYahoo('^NDX', options, http); }
    catch (error) { warnings.push(`NDX crosscheck no disponible: ${error instanceof Error ? error.message : String(error)}`); }
    if (secondary) {
      rawSources.push(secondary);
      crosscheck = provider === 'YAHOO' ? crosscheckNdx(ndx.observations, secondary.observations) : crosscheckNdx(secondary.observations, ndx.observations);
      if (crosscheck.discrepancies.length) {
        const message = `NDX crosscheck failed: ${crosscheck.discrepancies.length} closes differ by more than ${crosscheck.toleranceUsd} USD; first ${JSON.stringify(crosscheck.discrepancies[0])}`;
        if (options.ndxDiscrepancyPolicy !== 'REPORT') throw new Error(message);
        warnings.push(`${message}. RESEARCH REPORT: explicit primary ${provider}, no reconciliation or silent replacement.`);
      }
      warnings.push(`NDX crosscheck Yahoo/FRED: ${crosscheck.commonSessions} cierres, tolerancia ${crosscheck.toleranceUsd} USD; no implica verificación independiente de las fuentes originales.`);
      if (!crosscheck.commonSessions) warnings.push('NDX crosscheck sin sesiones comunes; no confirmado.');
    }
  } else warnings.push('NDX crosscheck desactivado explícitamente.');
  if (options.reconstructWorldPre2001) warnings.push('World pre-2001 reconstruido aproximadamente según §6; NETR/Price a 2000-12-29 distribuido exponencialmente desde 1998-12-31, tendencia basada en precio escalado. Esta reconstrucción usa un ancla futura y SOLO es investigación, no señales de producción de esa época.');
  const dataset = createDataset([ndx, spy, qqq, net, eur, usd].flatMap((result) => result.observations), rawSources.map((result) => ({ ...result.provenance, rawBody: result.raw })), { asOf: options.asOf, reconstructWorldPre2001: options.reconstructWorldPre2001 }, (http.now ?? (() => new Date()))().toISOString(), warnings);
  if (crosscheck) dataset.ndxCrosscheck = crosscheck;
  const expectedEnd = [options.end, latestCompleteSession(options.asOf)].sort()[0];
  const expected = nyseSessions(options.start, expectedEnd).filter((session) => session >= dataset.rows[0].session);
  const present = new Set(dataset.rows.map((row) => row.session));
  const missing = expected.filter((session) => !present.has(session));
  if (missing.length) dataset.warnings.push(`${missing.length} sesiones NYSE sin todas las series; intersección sin forward-fill. Primera: ${missing[0]}, última: ${missing.at(-1)}.`);
  const last = dataset.rows.at(-1)!.session;
  if (expected.at(-1) && last !== expected.at(-1)) throw new Error(`Historical data incomplete: last common ${last}, expected ${expected.at(-1)}`);
  return { dataset, rawSources, crosscheck };
}

/** Append only new sessions; previous observations and raw responses remain the historical authority. */
export function appendHistoricalDataset(previous: MarketDataset, incremental: MarketDataset): MarketDataset {
  if (previous.synthetic || incremental.synthetic || previous.ndxCrosscheck || incremental.ndxCrosscheck) throw new Error('Incremental merge requires real datasets without NDX crosscheck metadata');
  if (previous.reconstruction !== incremental.reconstruction || previous.calendarRevision !== incremental.calendarRevision) throw new Error('Incremental datasets use different reconstruction or calendar');
  const previousNdx = previous.observations.find(item => item.series === 'NDX_USD');
  const incrementalNdx = incremental.observations.find(item => item.series === 'NDX_USD');
  if (!previousNdx || !incrementalNdx || previousNdx.source !== incrementalNdx.source) throw new Error('Incremental NDX provider differs from the previous dataset');
  const last = previous.rows.at(-1)?.session, first = incremental.rows[0]?.session;
  if (!last || !first || first <= last) throw new Error('Incremental dataset must contain only later sessions');
  return createDataset([...previous.observations, ...incremental.observations], [...previous.sources, ...incremental.sources], {
    asOf: incremental.asOf, reconstructWorldPre2001: previous.reconstruction !== 'NONE',
  }, incremental.createdAt, [...new Set([...previous.warnings, ...incremental.warnings])]);
}

