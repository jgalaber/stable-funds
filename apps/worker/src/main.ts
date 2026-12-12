import { parseArgs, promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, extname } from 'node:path';
import { downloadHistorical, appendHistoricalDataset, latestCompleteSession, exportDatasetJson, importDatasetJson, importDatasetCsv, validateMarketRows, parseNasdaq15Input, parseNasdaq15Dataset, exportNasdaq15Dataset, NASDAQ15_ARCHIVE_SHA256, type MarketDataset, type Nasdaq15ResearchDataset } from '@stable-funds/infrastructure/market';
import { DEFAULT_CONFIG, NASDAQ15_CONFIG, createStrategyConfig, initialState } from '@stable-funds/domain';
import { replay, compareStrategies, exportBacktestJson, exportBacktestCsv, exportExecutionsCsv, exportComparisonCsv, auditReferences, auditNasdaq15Parity } from '@stable-funds/backtest';
import type { BacktestStrategy, MarketRow } from '@stable-funds/contracts';

const help = `Stable Funds — herramientas locales, sin servidor ni base de datos

pnpm worker help
pnpm worker download --start YYYY-MM-DD --end YYYY-MM-DD --output data/market.json
  [--ndx-provider YAHOO|FRED] [--ndx-policy REJECT|REPORT] [--no-crosscheck]
  [--previous data/market-anterior.json] [--reconstruct-world-pre2001]
pnpm worker n15-import --file paquete.zip|input.csv --output data/n15-research.json
pnpm worker backtest --file dataset.json|dataset.csv|paquete.zip --strategy STRATEGY --output reports/run
  [--monthly EUR] [--transit 0|2|4|7] [--warmup STRICT|RESEARCH_PERMISSIVE]
  [--start YYYY-MM-DD] [--end YYYY-MM-DD]

STRATEGY: V3_SIMPLE_75, V3_SMART, V3_NO_FLOWS, V3_N15 (DCA100),
          V3_N15_FROZEN_20261210 (DCA75), CONTROL_50_50,
          WORLD_BH, SP500_BH, NASDAQ_BH.
Download consulta proveedores reales y escribe MarketDataset con procedencia; no publica nada.
REJECT es la política NDX por defecto. REPORT y World pre-2001 son investigación, no señales operativas.
--no-crosscheck exige FRED como fuente NDX primaria y deja constancia de que no hay contraste Yahoo/FRED.
--previous conserva capturas anteriores y descarga solo sesiones nuevas; exige FRED y --no-crosscheck.
N15 verifica el hash congelado del CSV (y del ZIP si se proporciona); ZIP requiere unzip.
Backtest es offline; JSON/CSV de mercado requieren procedencia. Arrays solo para fixtures SYNTHETIC.
Ni backups personales ni credenciales forman parte de market.json. Publicar exige derechos de redistribución.
Carteras y copias JSON se gestionan en Datos de la web. Migración SQLite antigua: pnpm migrate:local --help.
`;

function required(value: string | undefined, flag: string): string {
  if (!value) throw new Error(`Missing ${flag}`);
  return value;
}
function euros(value: string | undefined, fallback = '150'): number {
  const text = value ?? fallback;
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw new Error('--monthly must be a non-negative EUR decimal with at most two places');
  const [whole, fraction = ''] = text.split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount)) throw new Error('--monthly exceeds safe integer cents');
  return amount;
}
async function loadRows(filename: string): Promise<{ rows: MarketRow[]; dataset?: MarketDataset; n15?: Nasdaq15ResearchDataset }> {
  const extension = extname(filename).toLowerCase();
  if (extension === '.zip') {
    const hash = createHash('sha256').update(await readFile(filename)).digest('hex');
    if (hash !== NASDAQ15_ARCHIVE_SHA256) throw new Error('ZIP does not match the frozen V3_N15 archive hash');
    const { stdout } = await promisify(execFile)('unzip', ['-p', filename, 'v3n15_delivery/input.csv'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    const n15 = parseNasdaq15Input(stdout, hash);
    return { rows: n15.rows, n15 };
  }
  const content = await readFile(filename, 'utf8');
  if (extension === '.csv' && content.startsWith(',World,Nasdaq,SP500,NDX,Money,')) {
    const n15 = parseNasdaq15Input(content, NASDAQ15_ARCHIVE_SHA256);
    return { rows: n15.rows, n15 };
  }
  if (extension === '.csv') {
    const dataset = importDatasetCsv(content);
    return { rows: dataset.rows, dataset };
  }
  const parsed: unknown = JSON.parse(content);
  if (parsed && !Array.isArray(parsed) && typeof parsed === 'object' && 'schemaVersion' in parsed && parsed.schemaVersion === 'V3_N15_RESEARCH_V1') {
    const n15 = parseNasdaq15Dataset(parsed);
    return { rows: n15.rows, n15 };
  }
  if (Array.isArray(parsed)) {
    if (!parsed.length || !parsed.every(row => row?.synthetic === true && String(row.source).includes('SYNTHETIC'))) throw new Error('Real imports require a provenance-bearing schemaVersion 1 dataset, not a bare array');
    validateMarketRows(parsed);
    return { rows: parsed as MarketRow[] };
  }
  const dataset = importDatasetJson(content);
  return { rows: dataset.rows, dataset };
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, strict: true, options: {
    help: { type: 'boolean', short: 'h' }, file: { type: 'string' }, output: { type: 'string' },
    strategy: { type: 'string' }, monthly: { type: 'string' }, transit: { type: 'string' }, warmup: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, 'reconstruct-world-pre2001': { type: 'boolean', default: false },
    'ndx-provider': { type: 'string' }, 'ndx-policy': { type: 'string' }, 'no-crosscheck': { type: 'boolean', default: false },
    previous: { type: 'string' },
  } });
  if (values.help || positionals[0] === 'help' || positionals.length === 0) { console.log(help); return; }
  const command = positionals[0];
  if (positionals.length !== 1 || !['download', 'n15-import', 'backtest'].includes(command!)) throw new Error(`Unknown command.\n${help}`);
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  if (command === 'download') {
    if (values['ndx-provider'] && !['YAHOO', 'FRED'].includes(values['ndx-provider'])) throw new Error('--ndx-provider must be YAHOO or FRED');
    if (values['ndx-policy'] && !['REJECT', 'REPORT'].includes(values['ndx-policy'])) throw new Error('--ndx-policy must be REJECT or REPORT');
    if (values['no-crosscheck'] && values['ndx-provider'] !== 'FRED') throw new Error('--no-crosscheck requires --ndx-provider FRED');
    if (values.previous && (values['ndx-provider'] !== 'FRED' || !values['no-crosscheck'])) throw new Error('--previous requires --ndx-provider FRED --no-crosscheck');
    const output = required(values.output, '--output');
    const asOf = new Date().toISOString(), end = required(values.end, '--end');
    const previous = values.previous ? importDatasetJson(await readFile(values.previous, 'utf8')) : null;
    let start = required(values.start, '--start');
    if (previous) start = new Date(Date.parse(`${previous.rows.at(-1)!.session}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const expectedEnd = [end, latestCompleteSession(asOf)].sort()[0]!;
    let dataset: MarketDataset;
    if (previous && start > expectedEnd) dataset = previous;
    else {
      const incremental = (await downloadHistorical({
        start, end, asOf,
        reconstructWorldPre2001: values['reconstruct-world-pre2001'],
        ndxProvider: values['ndx-provider'] as 'YAHOO' | 'FRED' | undefined,
        ndxDiscrepancyPolicy: values['ndx-policy'] as 'REJECT' | 'REPORT' | undefined,
        crosscheck: !values['no-crosscheck'],
      })).dataset;
      dataset = previous ? appendHistoricalDataset(previous, incremental) : incremental;
    }
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, exportDatasetJson(dataset), { encoding: 'utf8', mode: 0o600 });
    print({ output, sessions: dataset.rows.length, addedSessions: dataset.rows.length - (previous?.rows.length ?? 0), synthetic: dataset.synthetic, warnings: dataset.warnings, published: false });
    return;
  }
  const { rows, dataset, n15 } = await loadRows(required(values.file, '--file'));
  const output = required(values.output, '--output');
  if (command === 'n15-import') {
    if (!n15) throw new Error('Expected the frozen V3_N15 ZIP, input.csv or research JSON');
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, exportNasdaq15Dataset(n15), { encoding: 'utf8', mode: 0o600 });
    print({ output, sessions: rows.length, monthlyContributionCents: n15.monthlyContributionCents, archiveSha256: n15.sourceArchiveSha256, inputSha256: n15.sourceInputSha256 });
    return;
  }
  const strategy = required(values.strategy, '--strategy') as BacktestStrategy;
  if (!['V3_SIMPLE_75', 'V3_SMART', 'V3_NO_FLOWS', 'V3_N15', 'V3_N15_FROZEN_20261210', 'CONTROL_50_50', 'WORLD_BH', 'SP500_BH', 'NASDAQ_BH'].includes(strategy)) throw new Error('Invalid --strategy; see pnpm worker help');
  const n15Engine = strategy === 'V3_N15' || strategy === 'V3_N15_FROZEN_20261210';
  const transit = Number(values.transit ?? (n15Engine ? '4' : '0'));
  if (![0, 2, 4, 7].includes(transit)) throw new Error('--transit must be 0, 2, 4 or 7 sessions');
  const warmup = values.warmup ?? (n15Engine && n15 ? 'RESEARCH_PERMISSIVE' : 'STRICT');
  if (warmup !== 'STRICT' && warmup !== 'RESEARCH_PERMISSIVE') throw new Error('--warmup must be STRICT or RESEARCH_PERMISSIVE');
  const config = n15Engine
    ? strategy === 'V3_N15_FROZEN_20261210'
      ? { ...NASDAQ15_CONFIG, monthlyContributionCents: euros(values.monthly, '400') }
      : createStrategyConfig('V3_N15', DEFAULT_CONFIG.initialCapitalCents, euros(values.monthly, '400'))
    : createStrategyConfig('V3_BALANCED', DEFAULT_CONFIG.initialCapitalCents, euros(values.monthly));
  const options = { config, execution: { additionalTransitSessions: transit as 0 | 2 | 4 | 7, feeBps: transit === 0 ? 0 : 10 }, warmup,
    start: values.start, end: values.end, initialState: { ...initialState(), athUsd: dataset?.initialAthUsd ?? n15?.initialAthUsd ?? 0 },
    ...(n15Engine && n15 ? { frozenTargets: n15.expectedTargets } : {}),
  } as const;
  const simulated = replay(rows, { ...options, strategy });
  const result = { ...simulated, warnings: [...simulated.warnings, ...(dataset?.warnings ?? [])] };
  const comparisons = compareStrategies(rows, options).map(item => ({ ...item, warnings: [...item.warnings, ...(dataset?.warnings ?? [])] }));
  await mkdir(output, { recursive: true });
  const audit = auditReferences(result) as unknown as Record<string, unknown>;
  if (n15) audit.nasdaq15Parity = auditNasdaq15Parity(simulated, n15.expectedTargets);
  await Promise.all([
    writeFile(join(output, 'result.json'), exportBacktestJson(result)), writeFile(join(output, 'nav.csv'), exportBacktestCsv(result)),
    writeFile(join(output, 'executions.csv'), exportExecutionsCsv(result)), writeFile(join(output, 'comparison.csv'), exportComparisonCsv(comparisons)),
    writeFile(join(output, 'audit.json'), JSON.stringify(audit, null, 2) + '\n'),
  ]);
  print({ output, strategy, synthetic: result.synthetic, sessions: result.sessions, metrics: result.metrics, warnings: result.warnings });
}
try { await main(); }
catch (error) { console.error(error instanceof Error ? error.message : 'Local tool failed'); process.exitCode = 1; }
