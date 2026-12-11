import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDataset, exportDatasetJson, type DatasetSource, type MarketDataset } from './dataset.js';
import { crosscheckNdx, parseFred, parseMsci, parseYahoo, type ProviderResult } from './providers.js';

// Offline transformation of captured ORIGINAL HTTP responses, not a fixture seed.
export async function captureOriginalHistorical(directory = 'data/historical-attempts', output = 'data/research-original.json', asOf = '2026-12-09T13:14:26Z'): Promise<MarketDataset> {
  const names = ['yahoo-ndx', 'yahoo-spy', 'yahoo-qqq', 'msci-eur-netr', 'msci-eur-strd', 'msci-usd-strd', 'fred-ndx'] as const;
  const sources: DatasetSource[] = [], results: ProviderResult[] = [];
  for (const name of names) {
    const metadata = JSON.parse(await readFile(resolve(directory, `${name}.metadata.json`), 'utf8')) as { url: string; attemptedAt: string; status: number; bytes: number; sha256: string; headers: Record<string, string>; error: string | null };
    if (metadata.status !== 200 || metadata.error) throw new Error(`Original capture failed: ${name}`);
    const provider = name.startsWith('yahoo') ? 'YAHOO' : name.startsWith('msci') ? 'MSCI' : 'FRED';
    const rawBody = await readFile(resolve(directory, `${name}.response`), 'utf8');
    const provenance: DatasetSource = { provider, url: metadata.url, fetchedAt: metadata.attemptedAt, sha256: metadata.sha256, revision: `${provider}:${metadata.sha256}`, bytes: metadata.bytes, rawBody, contentType: Object.entries(metadata.headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? '', attempts: [{ url: metadata.url, attempt: 1, startedAt: metadata.attemptedAt, status: metadata.status, error: null }] };
    const document = { body: rawBody, provenance }; sources.push(provenance);
    results.push(name === 'yahoo-ndx' ? parseYahoo(document, '^NDX', asOf) : name === 'yahoo-spy' ? parseYahoo(document, 'SPY', asOf) : name === 'yahoo-qqq' ? parseYahoo(document, 'QQQ', asOf) : name === 'fred-ndx' ? parseFred(document, asOf) : parseMsci(document, name === 'msci-usd-strd' ? 'USD' : 'EUR', name === 'msci-eur-netr' ? 'NETR' : 'STRD', asOf));
  }
  const crosscheck = crosscheckNdx(results[0].observations, results[6].observations);
  const dataset = createDataset(results.slice(0, 6).flatMap((result) => result.observations), sources, { asOf, reconstructWorldPre2001: true }, new Date().toISOString(), [
    `RESEARCH REPORT: primary original Yahoo ^NDX preserved; ${crosscheck.discrepancies.length} closes differ from FRED by >${crosscheck.toleranceUsd} USD. No replacements. Production rejects this by default.`,
    'World pre2001 is an approximate reconstruction using future NETR/Price anchor2000-12-29, exponential since1998-12-31. Price-scaled trend, NETR momentum and returns. Research only.',
    'Original FX World Price EUR / World Price USD, same MSCI sessions; exact fixing clock is not exposed by endpoint.',
    'This dataset is not a claim that published backtest results have been reproduced.',
  ]);
  dataset.ndxCrosscheck = crosscheck;
  await mkdir(resolve(output, '..'), { recursive: true });
  await writeFile(output, exportDatasetJson(dataset));
  await writeFile(resolve(output, '..', 'ndx-crosscheck.json'), JSON.stringify(crosscheck, null, 2) + '\n');
  await writeFile(resolve(output, '..', 'ndx-crosscheck.csv'), 'session,yahoo,fred,difference\n' + crosscheck.discrepancies.map((row) => `${row.session},${row.yahoo},${row.fred},${row.difference}`).join('\n') + '\n');
  return dataset;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dataset = await captureOriginalHistorical(process.argv[2], process.argv[3], process.argv[4]);
  console.log(JSON.stringify({ rows: dataset.rows.length, first: dataset.rows[0].session, last: dataset.rows.at(-1)?.session, reconstruction: dataset.reconstruction, discrepancies: dataset.ndxCrosscheck?.discrepancies.length }));
}
