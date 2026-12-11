import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { validateLocalBackup } from '@stable-funds/application/local';
import type { Portfolio, MarketRow } from '@stable-funds/contracts';
import type { LocalBackup } from '@stable-funds/contracts/local';
import type { DatasetAudit, ConfigurationRevision, LedgerRecord } from '@stable-funds/contracts/repository';

// One-way extraction only. SQLite and its WAL remain the authoritative legacy copy.
const { values } = parseArgs({ options: { file: { type: 'string' }, output: { type: 'string' }, help: { type: 'boolean' } }, strict: true });
if (values.help) {
  console.log('pnpm migrate:local --file data/previous.sqlite --output data/browser-backup.json\nReads a consistent read-only snapshot; exports no accounts, sessions or passwords. Never publish this private JSON.');
} else {
  if (!values.file || !values.output) throw new Error('--file and --output are required');
  if (resolve(values.file) === resolve(values.output)) throw new Error('Output must differ from the database');
  const db = new DatabaseSync(values.file, { readOnly: true });
  let backup: LocalBackup;
  try {
    db.exec('BEGIN');
    const portfolios = db.prepare('SELECT portfolio_json FROM portfolios ORDER BY id').all().map(row => {
      const { ownerUserId: ignored, ...portfolio } = JSON.parse(String(row.portfolio_json));
      return portfolio as Portfolio;
    });
    const configurations = portfolios.map(portfolio => ({ portfolioId: portfolio.id, revisions: db.prepare('SELECT p.effective_session,p.created_at,c.hash,c.config_json FROM portfolio_configs p JOIN strategy_configs c ON c.hash=p.config_hash WHERE p.portfolio_id=? ORDER BY p.effective_session').all(portfolio.id).map(row => ({ configHash: String(row.hash), config: JSON.parse(String(row.config_json)), effectiveSession: String(row.effective_session), createdAt: String(row.created_at) } as ConfigurationRevision)) }));
    const ledger: LedgerRecord[] = portfolios.filter(portfolio => portfolio.mode === 'MANUAL').flatMap(portfolio => db.prepare("SELECT event_json FROM ledger_events WHERE portfolio_id=? AND source_revision='MANUAL' ORDER BY effective_at,rowid").all(portfolio.id).map(row => JSON.parse(String(row.event_json)) as LedgerRecord));
    const rows = db.prepare('SELECT row_json FROM market_rows ORDER BY session').all().map(row => JSON.parse(String(row.row_json)) as MarketRow);
    const audits = db.prepare('SELECT audit_json,dataset_json FROM dataset_imports ORDER BY rowid').all().map(row => {
      const audit = JSON.parse(String(row.audit_json)) as DatasetAudit;
      const payload = JSON.parse(String(row.dataset_json));
      // Older captures predate coverage metadata; recover it from the hashed original dataset.
      return { ...audit, payload, coveredSessions: audit.coveredSessions ?? payload.rows.map((row: MarketRow) => row.session) };
    });
    backup = validateLocalBackup({ format: 'stable-funds-local', version: 1, exportedAt: new Date().toISOString(), portfolios, configurations, ledger, market: { rows, audits } });
    db.exec('COMMIT');
  } finally { db.close(); }
  await mkdir(dirname(resolve(values.output)), { recursive: true });
  await writeFile(values.output, JSON.stringify(backup) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({ output: values.output, portfolios: backup.portfolios.length, manualEvents: backup.ledger.length, marketSessions: backup.market.rows.length, credentialsExported: false }));
}
