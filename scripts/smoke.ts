import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PortfolioService } from '@stable-funds/application';
import { restoreLocalBackup, validateLocalBackup, exportLedgerCsv } from '@stable-funds/application/local';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { createSyntheticMarketRows, SYNTHETIC_DATA_NOTICE } from '@stable-funds/fixtures';
import type { BacktestResult } from '@stable-funds/contracts';

// Real portable repository and shared financial engine; fixtures are not provider observations.
const rows = createSyntheticMarketRows({ sessions: 360, flat: true });
const now = () => new Date(`${rows.at(-1)!.session}T23:59:59.999Z`);
const repository = new LocalRepository();
const service = new PortfolioService(repository, { now });
const temporary = await mkdtemp(join(tmpdir(), 'stable-funds-smoke-'));
try {
  console.log(SYNTHETIC_DATA_NOTICE);
  service.createPortfolio({ id: 'paper', name: 'SYNTHETIC flat-price PAPER', mode: 'PAPER', synthetic: true, startSession: rows[0]!.session });
  service.createPortfolio({ id: 'manual', name: '=SYNTHETIC manual, "portable"', mode: 'MANUAL', synthetic: true, startSession: rows[0]!.session });
  assert.equal(service.summary('paper').equityCents, null, 'No invented valuation before market import');
  service.importRows(rows);
  service.runDaily('paper');
  const performance = service.performance('paper');
  const summary = service.summary('paper');
  assert.ok(performance.nav.length > 0);
  const months = new Set(performance.nav.slice(1).map(point => point.session.slice(0, 7)).filter(month => month !== performance.nav[0]!.session.slice(0, 7))).size;
  const contributed = 500_000 + months * 15_000;
  assert.equal(summary.contributedCents, contributed);
  assert.equal(summary.equityCents, contributed, 'Flat prices conserve external cash');
  assert.equal(summary.profitCents, 0);
  assert.ok(Math.abs(performance.metrics!.twr ?? NaN) < 1e-10, 'Contributions cannot manufacture TWR');
  for (const point of performance.nav) {
    assert.ok(Math.abs(point.nav - performance.nav[0]!.nav) < 1e-10);
    assert.equal(Object.values(point.positions).reduce((sum, amount) => sum + amount, 0) + point.transitCents, point.equityCents);
  }
  const snapshots = structuredClone(repository.snapshots('paper'));
  const ledger = structuredClone(repository.ledger('paper'));
  service.runDaily('paper');
  assert.deepEqual(repository.snapshots('paper'), snapshots, 'Repeated processing is idempotent');
  assert.deepEqual(repository.ledger('paper'), ledger);

  const event = { type: 'CONTRIBUTION' as const, amountCents: 25_000, effectiveAt: rows[0]!.session, idempotencyKey: 'portable-deposit' };
  assert.equal(service.recordLedgerEvent('manual', event).duplicate, false);
  assert.equal(service.recordLedgerEvent('manual', event).duplicate, true);
  assert.equal(service.summary('manual').contributedCents, 25_000);
  assert.equal(service.performance('manual').metrics, null, 'Manual ledger is not simulated personal performance');
  const beforeRollback = repository.exportBackup(now().toISOString());
  assert.throws(() => repository.transaction(() => {
    service.createPortfolio({ id: 'rolled-back', name: 'Must not survive', mode: 'MANUAL', startSession: rows[0]!.session });
    throw new Error('transaction rollback');
  }));
  assert.deepEqual(repository.exportBackup(now().toISOString()), beforeRollback);

  const text = JSON.stringify(repository.exportBackup(now().toISOString()));
  const backup = validateLocalBackup(JSON.parse(text));
  assert.equal(backup.format, 'stable-funds-local');
  assert.equal(backup.version, 1);
  assert.ok(!text.includes('password') && !text.includes('ownerUserId') && !text.includes('sf_session'));
  const restored = restoreLocalBackup(JSON.parse(text), { now });
  const reopened = new PortfolioService(restored, { now });
  assert.deepEqual(restored.exportBackup(now().toISOString()), backup, 'Portable JSON preserves all authoritative inputs');
  assert.deepEqual(reopened.summary('paper'), service.summary('paper'), 'Restore reconstructs financial derivatives');
  assert.deepEqual(reopened.ledgerEvents('manual'), service.ledgerEvents('manual'));
  assert.deepEqual(reopened.performance('paper'), performance);
  assert.throws(() => restoreLocalBackup({ ...backup, version: 999 }, { now }));
  assert.throws(() => validateLocalBackup({ ...backup, ledger: [...backup.ledger, { ...backup.ledger[0], portfolioId: 'missing' }] }));
  assert.deepEqual(repository.exportBackup(now().toISOString()), backup, 'Invalid import cannot mutate the existing repository');
  const csv = exportLedgerCsv(restored);
  assert.ok(csv.includes('portable-deposit'));
  assert.ok(csv.includes('""portable""'), 'CSV quotes must be escaped');
  assert.ok(csv.includes("'=SYNTHETIC"), 'Spreadsheet formula injection must be neutralized');

  const dataset = join(temporary, 'synthetic.json');
  const reports = join(temporary, 'reports');
  await writeFile(dataset, JSON.stringify(rows));
  const execute = promisify(execFile);
  const { stdout: help } = await execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', '--help']);
  assert.ok(help.includes('download') && help.includes('n15-import') && help.includes('backtest'));
  await execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', 'backtest', '--file', dataset, '--strategy', 'V3_SIMPLE_75', '--output', reports, '--monthly', '150', '--warmup', 'RESEARCH_PERMISSIVE'], { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
  const exported = JSON.parse(await readFile(join(reports, 'result.json'), 'utf8')) as { schemaVersion: number; mode: string; result: BacktestResult };
  assert.equal(exported.schemaVersion, 1);
  assert.equal(exported.mode, 'PAPER_SIMULATION');
  assert.equal(exported.result.synthetic, true);
  assert.equal(exported.result.metrics.finalEquityCents, contributed);
  assert.equal(exported.result.metrics.contributedCents, contributed);
  assert.deepEqual(exported.result.nav, repository.snapshots('paper').flatMap(snapshot => snapshot.nav ? [snapshot.nav] : []), 'CLI and workspace use the same financial simulation');
  for (const filename of ['nav.csv', 'executions.csv', 'comparison.csv', 'audit.json']) assert.ok((await readFile(join(reports, filename), 'utf8')).trim());
  console.log('Offline financial engine, portable JSON restore and CLI smoke passed (SYNTHETIC).');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
